import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ApprovalOrderSchema,
  assertStaffAuthorized,
  calculateCampaignAllocation,
  NoticeRecordSchema,
  PolicyVersionSchema,
  RosterEntrySchema,
  SchoolSchema,
  StaffAssignmentSchema,
  transitionCampaign,
  type Campaign,
} from '../src/index.js';

function loadFixture<T>(relativePath: string): T {
  const fullPath = resolve(import.meta.dirname, '../../../fixtures', relativePath);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

describe('scoped permissions, staleness, and campaign state machine', () => {
  const school = SchoolSchema.parse(loadFixture('school.json'));
  const staff = loadFixture<unknown[]>('staff-users.json').map((u) => StaffAssignmentSchema.parse(u));
  const coordinator = staff.find((s) => s.role === 'COORDINATOR')!;
  const approver = staff.find((s) => s.role === 'APPROVER')!;
  const operator = staff.find((s) => s.role === 'OPERATOR')!;

  const roster = loadFixture<unknown[]>('roster.json').map((r) => RosterEntrySchema.parse(r));
  const notice = NoticeRecordSchema.parse(loadFixture('closure-notice.json'));
  const approval = ApprovalOrderSchema.parse(loadFixture('approval-order.json'));
  const policy = PolicyVersionSchema.parse(loadFixture('policy-v1.json'));

  const { snapshot } = calculateCampaignAllocation({
    school,
    roster,
    notice,
    approval,
    policy,
    selectedDates: ['2026-01-19', '2026-01-20', '2026-01-21'],
    selectedBands: ['PRIMARY', 'UPPER_PRIMARY'],
  });

  const baseDraft: Campaign = {
    campaignId: 'camp-demo-01',
    schoolId: school.schoolId,
    districtId: school.districtId,
    state: 'DRAFT',
    version: 1,
    pickupSite: school.pickupSites[0]!,
    pickupWindow: {
      startsAt: '2026-12-19T03:30:00Z',
      endsAt: '2026-12-19T07:30:00Z',
      timezone: 'Asia/Kolkata',
    },
    snapshot,
    issuedCount: 0,
    collectedCount: 0,
    collectedGrainGrams: 0,
  };

  it('enforces role, school, district, and pickup site scoping', () => {
    expect(() =>
      assertStaffAuthorized(coordinator, 'campaign:approve', {
        districtId: school.districtId,
        schoolId: school.schoolId,
      }),
    ).toThrow(/not authorised/);

    expect(() =>
      assertStaffAuthorized({ ...coordinator, schoolId: 'other-school' }, 'campaign:submit', {
        districtId: school.districtId,
        schoolId: school.schoolId,
      }),
    ).toThrow(/not assigned to this school/);

    expect(() =>
      assertStaffAuthorized({ ...operator, pickupSiteId: 'other-site' }, 'pickup:redeem', {
        districtId: school.districtId,
        schoolId: school.schoolId,
        pickupSiteId: 'site-hall-01',
      }),
    ).toThrow(/not assigned to this pickup site/);
  });

  it('runs the full happy path and supports idempotent publish retry', () => {
    const submitted = transitionCampaign({
      campaign: baseDraft,
      actor: coordinator,
      action: 'submit',
      expectedVersion: 1,
      nowUtc: '2026-12-18T01:00:00Z',
    }).campaign;
    expect(submitted.state).toBe('IN_REVIEW');
    expect(submitted.version).toBe(2);

    const approved = transitionCampaign({
      campaign: submitted,
      actor: approver,
      action: 'approve',
      expectedVersion: 2,
      nowUtc: '2026-12-18T02:00:00Z',
      notice,
      approval,
    }).campaign;
    expect(approved.state).toBe('APPROVED');
    expect(approved.version).toBe(3);

    const published = transitionCampaign({
      campaign: approved,
      actor: coordinator,
      action: 'publish',
      expectedVersion: 3,
      nowUtc: '2026-12-18T03:00:00Z',
    });
    expect(published.campaign.state).toBe('PUBLISHED');
    expect(published.campaign.issuedCount).toBe(6);
    expect(published.idempotentReplay).toBe(false);

    // Retry publish returns idempotent result
    const replay = transitionCampaign({
      campaign: published.campaign,
      actor: coordinator,
      action: 'publish',
      expectedVersion: 4,
      nowUtc: '2026-12-18T03:05:00Z',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.campaign.version).toBe(4);
  });

  it('blocks self-approval, stale versions, stale sources, and forbidden transitions', () => {
    const submitted = transitionCampaign({
      campaign: baseDraft,
      actor: coordinator,
      action: 'submit',
      expectedVersion: 1,
      nowUtc: '2026-12-18T01:00:00Z',
    }).campaign;

    // Same cognitoSub acting as APPROVER is blocked
    expect(() =>
      transitionCampaign({
        campaign: submitted,
        actor: { ...approver, cognitoSub: coordinator.cognitoSub },
        action: 'approve',
        expectedVersion: 2,
        nowUtc: '2026-12-18T02:00:00Z',
        notice,
        approval,
      }),
    ).toThrow(/distinct staff identity/);

    // Stale expectedVersion
    expect(() =>
      transitionCampaign({
        campaign: submitted,
        actor: approver,
        action: 'approve',
        expectedVersion: 1,
        nowUtc: '2026-12-18T02:00:00Z',
        notice,
        approval,
      }),
    ).toThrow(/Campaign version mismatch/);

    // Stale source notice updatedAt
    expect(() =>
      transitionCampaign({
        campaign: submitted,
        actor: approver,
        action: 'approve',
        expectedVersion: 2,
        nowUtc: '2026-12-18T02:00:00Z',
        notice: { ...notice, updatedAt: '2026-12-18T01:30:00Z' },
        approval,
      }),
    ).toThrow(/Closure notice changed/);

    // Forbidden transition: DRAFT -> publish
    expect(() =>
      transitionCampaign({
        campaign: baseDraft,
        actor: coordinator,
        action: 'publish',
        expectedVersion: 1,
        nowUtc: '2026-12-18T01:00:00Z',
      }),
    ).toThrow(/Cannot perform "publish" when campaign is in state DRAFT/);
  });

  it('releases reserved dates on cancel only when collectedCount is 0', () => {
    const published: Campaign = {
      ...baseDraft,
      state: 'PUBLISHED',
      version: 4,
      issuedCount: 6,
      collectedCount: 0,
    };

    const cancelledZero = transitionCampaign({
      campaign: published,
      actor: approver,
      action: 'cancel',
      expectedVersion: 4,
      nowUtc: '2026-12-18T04:00:00Z',
      reason: 'Weather cleared and school reopened',
    });
    expect(cancelledZero.campaign.state).toBe('CANCELLED');
    expect(cancelledZero.releaseReservedDates).toBe(true);

    const cancelledAfterPickup = transitionCampaign({
      campaign: { ...published, collectedCount: 1, collectedGrainGrams: 300 },
      actor: approver,
      action: 'cancel',
      expectedVersion: 4,
      nowUtc: '2026-12-18T04:00:00Z',
      reason: 'Order superseded',
    });
    expect(cancelledAfterPickup.releaseReservedDates).toBe(false);
  });
});
