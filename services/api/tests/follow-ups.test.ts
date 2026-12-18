import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  findMissedPickups,
  type Campaign,
  type PassRecord,
  type StaffAssignment,
} from '@poshanpass/domain';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  MemoryDocumentStorage,
  MemoryTextractStarter,
  MemoryTokenSecret,
} from '../src/adapters/memoryAdapters.js';
import { buildMissedPickupReport } from '../src/reports/followUps.js';
import { DynamoPoshanPassRepository } from '../src/repos/dynamoRepo.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';
import { SAMPLE_SCHOOL_DIR, seedFixturesIntoRepository } from '../src/seed.js';
import { SAMPLE_HISTORY_SCHOOL, SAMPLE_HISTORY_STAFF, seedPastCampaigns } from '../src/seedPastCampaigns.js';

const repo = new MemoryPoshanPassRepository();
const nowMs = Date.parse('2026-12-18T00:00:00Z');
let staff: StaffAssignment;
let january: Campaign;
let december: Campaign;
let passes: PassRecord[];

beforeAll(async () => {
  const storage = new MemoryDocumentStorage();
  await seedFixturesIntoRepository(repo, SAMPLE_SCHOOL_DIR);
  await seedPastCampaigns({
    repo,
    storage,
    textractStarter: new MemoryTextractStarter(repo, storage),
    tokenSecret: new MemoryTokenSecret(),
    putDocument: (key, bytes) => { storage.putObject(key, bytes); },
    staffSubs: SAMPLE_HISTORY_STAFF, schoolId: SAMPLE_HISTORY_SCHOOL,
  });
  staff = (await repo.getStaffAssignment('demo-sub-coordinator-01'))!;
  const { items } = await repo.listCampaignsBySchool(staff.schoolId);
  december = items[0]!;
  january = items[1]!;
  passes = await repo.listCampaignPasses(january.campaignId);
});

describe('school missed pickup report', () => {
  it('reconciles both real sample campaigns without exposing credentials or changing pass records', async () => {
    const before = structuredClone(passes);
    const report = await buildMissedPickupReport({ repo, staff, nowMs });
    expect(report.summary).toEqual({
      closedCampaigns: 2,
      awaitingClosureCount: 0,
      totalAffectedStudents: 3,
      totalMissedPickups: 4,
      repeatMissStudents: 1,
      totalUncollectedGrams: 1700,
    });
    expect(report.items).toMatchObject([
      {
        studentId: 'stu-001',
        studentRef: 'BV-01',
        missedCount: 2,
        priority: 'HIGH',
        uncollectedGrams: 700,
        isRepeat: true,
        history: [
          { campaignId: january.campaignId, grainGrams: 500 },
          { campaignId: december.campaignId, grainGrams: 200 },
        ],
      },
      { studentRef: 'BV-02', missedCount: 1, priority: 'NORMAL', uncollectedGrams: 500 },
      { studentRef: 'BV-03', missedCount: 1, priority: 'NORMAL', uncollectedGrams: 500 },
    ]);
    expect(JSON.stringify(report)).not.toMatch(
      /codeDigest|derivationCounter|receipt|materialCost|token|actorSub/i,
    );
    expect(await repo.listCampaignPasses(january.campaignId)).toEqual(before);
  });

  it('follows the cursor past 20 campaigns and never loads passes for unfinished or cancelled campaigns', async () => {
    const index = new MemoryPoshanPassRepository();
    await index.saveCampaign(january, '2026-01-05T11:00:00Z');
    await index.saveCampaign(december, '2026-12-10T11:00:00Z');
    const states = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'CANCELLED', 'PUBLISHED'] as const;
    for (let i = 0; i < 20; i++) {
      await index.saveCampaign(
        {
          ...december,
          campaignId: 'extra-' + i,
          state: states[i % states.length]!,
        },
        '2026-12-13T10:00:00Z',
      );
    }
    const listCampaignPasses = vi.fn(repo.listCampaignPasses.bind(repo));
    const report = await buildMissedPickupReport({
      staff,
      nowMs,
      repo: {
        listCampaignsBySchool: index.listCampaignsBySchool.bind(index),
        getCampaign: index.getCampaign.bind(index),
        listCampaignPasses,
      },
    });
    expect(listCampaignPasses).toHaveBeenCalledTimes(2);
    expect(report.summary).toMatchObject({
      closedCampaigns: 2,
      awaitingClosureCount: 4,
      repeatMissStudents: 1,
    });
  });

  it('denies inactive staff, operators and approvers before reading history', async () => {
    const list = vi.fn();
    const reader = {
      listCampaignsBySchool: list,
      getCampaign: vi.fn(),
      listCampaignPasses: vi.fn(),
    };
    for (const role of ['APPROVER', 'OPERATOR', 'COORDINATOR'] as const) {
      await expect(
        buildMissedPickupReport({
          repo: reader,
          staff: { ...staff, role, active: role !== 'COORDINATOR' },
          nowMs,
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(list).not.toHaveBeenCalled();
  });

  it('rechecks school and district on the base record before reading passes', async () => {
    for (const scope of [{ schoolId: 'elsewhere' }, { districtId: 'elsewhere' }]) {
      const listCampaignPasses = vi.fn();
      const reader = {
        listCampaignsBySchool: async () => ({ items: [january], nextCursor: null }),
        getCampaign: async () => ({ ...january, ...scope }),
        listCampaignPasses,
      };
      await expect(buildMissedPickupReport({ repo: reader, staff, nowMs })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(listCampaignPasses).not.toHaveBeenCalled();
    }
  });

  it('handles stale and repeated DynamoDB index rows and paginated pass reads', async () => {
    const db = new DynamoPoshanPassRepository(
      'test-table',
      new DynamoDBClient({ region: 'ap-south-1' }),
    );
    const indexCursor = { PK: 'index-page-1' };
    const passCursor = { PK: 'pass-page-1' };
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        Items: [{ data: { ...january, state: 'PUBLISHED' } }],
        LastEvaluatedKey: indexCursor,
      })
      .mockResolvedValueOnce({ Item: { data: january } })
      .mockResolvedValueOnce({
        Items: passes.slice(0, 1).map((data) => ({ data })),
        LastEvaluatedKey: passCursor,
      })
      .mockResolvedValueOnce({ Items: passes.slice(1).map((data) => ({ data })) })
      .mockResolvedValueOnce({ Items: [{ data: january }, { data: december }] })
      .mockResolvedValueOnce({ Item: { data: { ...december, state: 'CANCELLED' } } });
    (db as unknown as { doc: { send: typeof send } }).doc = { send };
    const report = await buildMissedPickupReport({ repo: db, staff, nowMs });
    expect(report.summary).toMatchObject({
      closedCampaigns: 1,
      totalMissedPickups: 3,
      totalUncollectedGrams: 1500,
    });
    expect(send).toHaveBeenCalledTimes(6);
    const inputs = send.mock.calls.map(([command]) => command.input);
    expect(inputs[1]).toMatchObject({ ConsistentRead: true });
    expect(inputs[3]).toMatchObject({ ConsistentRead: true, ExclusiveStartKey: passCursor });
    expect(inputs[4]).toMatchObject({ IndexName: 'GSI1', ExclusiveStartKey: indexCursor });
  });
});

describe('closed campaign checks', () => {
  it('requires the window to end and the campaign to close before counting any misses', () => {
    expect(
      findMissedPickups(january, passes, Date.parse(january.pickupWindow.endsAt) - 1),
    ).toBeNull();
    expect(findMissedPickups(january, passes, Date.parse(january.closedAt!) - 1)).toBeNull();
    expect(
      findMissedPickups(january, passes, Date.parse(january.closedAt!))?.students,
    ).toHaveLength(3);
    expect(findMissedPickups({ ...january, state: 'CANCELLED' }, passes, nowMs)).toBeNull();
  });

  it('excludes cancelled passes even when a campaign was closed', () => {
    const cancelled = passes.map((p) =>
      p.state === 'ISSUED' ? { ...p, state: 'CANCELLED' as const } : p,
    );
    expect(findMissedPickups(january, cancelled, nowMs)?.students).toEqual([]);
  });

  it('requires evidence that a campaign was published and closed after its window ended', () => {
    for (const broken of [
      { ...january, publishedAt: undefined },
      { ...january, closedAt: undefined },
      { ...january, closedAt: january.pickupWindow.startsAt },
      { ...january, snapshot: undefined },
    ]) {
      expect(() => findMissedPickups(broken, passes, nowMs)).toThrow(/does not reconcile/);
    }
  });

  it('fails visibly on incomplete, duplicate or contradictory pass history', async () => {
    const issued = passes[0]!;
    const collected = passes.find((p) => p.state === 'COLLECTED')!;
    for (const bad of [
      passes.slice(1),
      [passes[1]!, ...passes.slice(1)],
      [{ ...issued, campaignId: december.campaignId }, ...passes.slice(1)],
      [{ ...issued, grainGrams: 1 }, ...passes.slice(1)],
      [{ ...issued, studentRef: 'incorrect' }, ...passes.slice(1)],
      [{ ...issued, receipt: collected.receipt }, ...passes.slice(1)],
      passes.map((p) => (p === collected ? { ...p, receipt: undefined } : p)),
    ]) {
      expect(() => findMissedPickups(january, bad, nowMs)).toThrow(/does not reconcile/);
    }
    await expect(
      buildMissedPickupReport({
        staff,
        nowMs,
        repo: {
          listCampaignsBySchool: async () => ({ items: [january], nextCursor: null }),
          getCampaign: async () => ({ ...january, collectedCount: 0 }),
          listCampaignPasses: async () => passes,
        },
      }),
    ).rejects.toMatchObject({ code: 'INCONSISTENT_HISTORY' });
  });
});
