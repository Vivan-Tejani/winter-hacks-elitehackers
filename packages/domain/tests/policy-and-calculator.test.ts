import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ApprovalOrderSchema,
  calculateCampaignAllocation,
  computeFamilyPassStatus,
  NoticeRecordSchema,
  PolicyVersionSchema,
  RosterEntrySchema,
  SchoolSchema,
  StaffAssignmentSchema,
  validatePolicyOrThrow,
  type RosterEntry,
} from '../src/index.js';

function loadFixture<T>(relativePath: string): T {
  const fullPath = resolve(import.meta.dirname, '../../../fixtures', relativePath);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

describe('fixtures, policy validation, and allocation calculation', () => {
  const school = SchoolSchema.parse(loadFixture('school.json'));
  const staffUsers = loadFixture<unknown[]>('staff-users.json').map((u) =>
    StaffAssignmentSchema.parse(u),
  );
  const roster = loadFixture<unknown[]>('roster.json').map((r) => RosterEntrySchema.parse(r));
  const notice = NoticeRecordSchema.parse(loadFixture('closure-notice.json'));
  const approval = ApprovalOrderSchema.parse(loadFixture('approval-order.json'));
  const policy = PolicyVersionSchema.parse(loadFixture('policy-v1.json'));

  it('validates all seeded phase 2 fixtures cleanly', () => {
    expect(staffUsers).toHaveLength(3);
    expect(roster).toHaveLength(8);
    expect(school.permittedBands).toEqual(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY']);
  });

  it('reproduces the PRD 300g primary / 450g upper-primary (750g total) calculation example', () => {
    const twoStudentRoster: RosterEntry[] = [
      roster.find((r) => r.studentId === 'stu-002')!, // Class I -> PRIMARY
      roster.find((r) => r.studentId === 'stu-005')!, // Class VI -> UPPER_PRIMARY
    ];

    const result = calculateCampaignAllocation({
      school,
      roster: twoStudentRoster,
      notice,
      approval,
      policy,
      selectedDates: ['2026-01-19', '2026-01-20', '2026-01-21'],
      selectedBands: ['PRIMARY', 'UPPER_PRIMARY'],
    });

    expect(result.snapshot.totalStudents).toBe(2);
    expect(result.snapshot.allocations[0]?.grainGrams).toBe(300);
    expect(result.snapshot.allocations[1]?.grainGrams).toBe(450);
    expect(result.snapshot.totalPlannedGrainGrams).toBe(750);
  });

  it('handles full seeded roster, excludes grade IX, and keeps Bal Vatika distinct', () => {
    const result = calculateCampaignAllocation({
      school,
      roster,
      notice,
      approval,
      policy,
      selectedDates: ['2026-01-21', '2026-01-19', '2026-01-20'], // unsorted input
      selectedBands: ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'],
    });

    expect(result.snapshot.approvedWorkingDates).toEqual([
      '2026-01-19',
      '2026-01-20',
      '2026-01-21',
    ]);
    // 7 eligible (1 Bal Vatika, 3 Primary, 3 Upper Primary) + 1 excluded Grade IX
    expect(result.snapshot.totalStudents).toBe(7);
    expect(result.excludedRoster).toEqual([
      {
        studentId: 'stu-008',
        studentRef: 'SYN-EXC-008',
        grade: 'IX',
        reason: 'UNSUPPORTED_GRADE',
      },
    ]);
    expect(result.snapshot.bandSummaries).toEqual([
      { band: 'BAL_VATIKA', studentCount: 1, grainGrams: 300, materialCostPaise: 2034 },
      { band: 'PRIMARY', studentCount: 3, grainGrams: 900, materialCostPaise: 6102 },
      { band: 'UPPER_PRIMARY', studentCount: 3, grainGrams: 1350, materialCostPaise: 9153 },
    ]);
    expect(result.snapshot.totalPlannedGrainGrams).toBe(2550);
    expect(result.snapshot.totalPlannedMaterialCostPaise).toBe(17289);
  });

  it('excludes Bal Vatika unless explicitly covered by approval, policy, school, and selection', () => {
    const approvalWithoutBalVatika = {
      ...approval,
      approvedBands: ['PRIMARY', 'UPPER_PRIMARY'] as const,
    };

    expect(() =>
      calculateCampaignAllocation({
        school,
        roster,
        notice,
        approval: { ...approvalWithoutBalVatika, approvedBands: ['PRIMARY', 'UPPER_PRIMARY'] },
        policy,
        selectedDates: ['2026-01-19'],
        selectedBands: ['BAL_VATIKA', 'PRIMARY'],
      }),
    ).toThrow(/Approval order does not cover band BAL_VATIKA/);

    const validWithoutBalVatika = calculateCampaignAllocation({
      school,
      roster,
      notice,
      approval: { ...approvalWithoutBalVatika, approvedBands: ['PRIMARY', 'UPPER_PRIMARY'] },
      policy,
      selectedDates: ['2026-01-19'],
      selectedBands: ['PRIMARY', 'UPPER_PRIMARY'],
    });
    expect(validWithoutBalVatika.excludedRoster).toContainEqual({
      studentId: 'stu-001',
      studentRef: 'SYN-BV-001',
      grade: 'BAL_VATIKA',
      reason: 'BAND_NOT_INCLUDED',
    });
  });

  it('supports optional material cost (null paisePerDay when materialCostType is NONE)', () => {
    const noCostPolicy = validatePolicyOrThrow({
      ...policy,
      materialCostType: 'NONE',
      ratesByBand: {
        PRIMARY: { gramsPerDay: 100, paisePerDay: null },
        UPPER_PRIMARY: { gramsPerDay: 150, paisePerDay: null },
      },
      permittedBands: ['PRIMARY', 'UPPER_PRIMARY'],
    });

    const result = calculateCampaignAllocation({
      school,
      roster,
      notice,
      approval,
      policy: noCostPolicy,
      selectedDates: ['2026-01-19', '2026-01-20'],
      selectedBands: ['PRIMARY', 'UPPER_PRIMARY'],
    });

    expect(result.snapshot.totalPlannedMaterialCostPaise).toBeNull();
    expect(result.snapshot.allocations.every((a) => a.materialCostPaise === null)).toBe(true);
  });

  it('rejects invalid rate ranges, non-integer grams, and mixed/unapproved dates', () => {
    expect(() =>
      validatePolicyOrThrow({
        ...policy,
        ratesByBand: {
          ...policy.ratesByBand,
          PRIMARY: { gramsPerDay: 100.5, paisePerDay: 678 },
        },
      }),
    ).toThrow(/Policy validation failed/);

    expect(() =>
      validatePolicyOrThrow({
        ...policy,
        effectiveFrom: '2026-04-01',
        effectiveTo: '2026-03-01',
      }),
    ).toThrow(/Policy validation failed/);

    // Mixed date outside approval
    expect(() =>
      calculateCampaignAllocation({
        school,
        roster,
        notice,
        approval,
        policy,
        selectedDates: ['2026-01-19', '2026-01-25'],
        selectedBands: ['PRIMARY'],
      }),
    ).toThrow(/outside the confirmed closure notice dates/);

    // Same fileId for notice and approval blocked
    expect(() =>
      calculateCampaignAllocation({
        school,
        roster,
        notice,
        approval: { ...approval, fileId: notice.fileId },
        policy,
        selectedDates: ['2026-01-19'],
        selectedBands: ['PRIMARY'],
      }),
    ).toThrow(/separate source documents/);
  });

  it('rejects oversized rosters (>80) and derives family pass statuses properly', () => {
    const oversizedRoster: RosterEntry[] = Array.from({ length: 81 }, (_, i) => ({
      studentId: `stu-${String(i + 1).padStart(3, '0')}`,
      studentRef: `SYN-${i + 1}`,
      grade: 'I',
      active: true,
    }));

    expect(() =>
      calculateCampaignAllocation({
        school,
        roster: oversizedRoster,
        notice,
        approval,
        policy,
        selectedDates: ['2026-01-19'],
        selectedBands: ['PRIMARY'],
      }),
    ).toThrow(/exceeds v1 campaign limit of 80/);

    const window = {
      startsAt: '2026-12-19T03:30:00Z',
      endsAt: '2026-12-19T07:30:00Z',
      timezone: 'Asia/Kolkata' as const,
    };

    expect(
      computeFamilyPassStatus('ISSUED', 'PUBLISHED', window, Date.parse('2026-12-19T02:00:00Z')),
    ).toBe('UPCOMING');
    expect(
      computeFamilyPassStatus('ISSUED', 'PUBLISHED', window, Date.parse('2026-12-19T05:00:00Z')),
    ).toBe('OPEN');
    expect(
      computeFamilyPassStatus('ISSUED', 'PUBLISHED', window, Date.parse('2026-12-19T08:00:00Z')),
    ).toBe('ENDED');
    expect(
      computeFamilyPassStatus('COLLECTED', 'CANCELLED', window, Date.parse('2026-12-19T08:00:00Z')),
    ).toBe('COLLECTED');
    expect(
      computeFamilyPassStatus('ISSUED', 'CANCELLED', window, Date.parse('2026-12-19T05:00:00Z')),
    ).toBe('CANCELLED');
  });
});
