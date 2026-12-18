import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { Campaign } from '@poshanpass/domain';
import { describe, expect, it, vi } from 'vitest';
import { DynamoPoshanPassRepository } from '../src/repos/dynamoRepo.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';
import { seedFixturesIntoRepository } from '../src/seed.js';

const published: Campaign = {
  campaignId: 'camp-race',
  schoolId: 'school-demo-01',
  districtId: 'dist-demo-sim-01',
  state: 'PUBLISHED',
  version: 4,
  pickupSite: { siteId: 'site-hall-01', label: 'Demo Hall', instructions: 'Main entrance.' },
  pickupWindow: {
    startsAt: '2026-12-19T03:30:00Z',
    endsAt: '2026-12-19T07:30:00Z',
    timezone: 'Asia/Kolkata',
  },
  issuedCount: 7,
  collectedCount: 0,
  collectedGrainGrams: 0,
};

const cancelParams = {
  campaign: { ...published, state: 'CANCELLED' as const, version: 5 },
  expectedVersion: 4,
  audit: {
    auditId: 'aud-1',
    campaignId: 'camp-race',
    action: 'cancel',
    actorSub: 'demo-sub-approver-01',
    version: 5,
    timestamp: '2026-12-19T05:00:00Z',
  },
  datesToRelease: ['2026-01-19'],
};

describe('cancelling while a pickup is being recorded', () => {
  it('rejects a cancellation based on a stale collected count and keeps the pickup', async () => {
    const repo = new MemoryPoshanPassRepository();
    // A pickup lands after the cancellation read the campaign with collectedCount 0.
    await repo.saveCampaign({ ...published, collectedCount: 1, collectedGrainGrams: 300 });

    await expect(repo.transitionCampaignWithAudit(cancelParams)).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });
    expect(await repo.getCampaign('camp-race')).toMatchObject({
      state: 'PUBLISHED',
      collectedCount: 1,
      collectedGrainGrams: 300,
    });
  });

  it('makes the DynamoDB write conditional on the collected count', async () => {
    const repo = new DynamoPoshanPassRepository(
      'table',
      new DynamoDBClient({ region: 'ap-south-1' }),
    );
    const send = vi.fn().mockResolvedValue({});
    (repo as unknown as { doc: { send: typeof send } }).doc = { send };

    await repo.transitionCampaignWithAudit(cancelParams);

    const update = send.mock.calls[0]![0].input.TransactItems[0].Update;
    expect(update.ConditionExpression).toContain('#data.collectedCount = :collectedCount');
    expect(update.ExpressionAttributeValues[':collectedCount']).toBe(0);

    send.mockRejectedValue(
      Object.assign(new Error('cancelled'), { name: 'TransactionCanceledException' }),
    );
    await expect(repo.transitionCampaignWithAudit(cancelParams)).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });
  });
});

describe('seeding with real Cognito users', () => {
  it('links each role to the given sub instead of the placeholder', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo, undefined, {
      COORDINATOR: 'sub-c',
      APPROVER: 'sub-a',
      OPERATOR: 'sub-o',
    });
    expect((await repo.getStaffAssignment('sub-c'))?.role).toBe('COORDINATOR');
    expect((await repo.getStaffAssignment('sub-a'))?.role).toBe('APPROVER');
    expect((await repo.getStaffAssignment('sub-o'))?.role).toBe('OPERATOR');
    expect(await repo.getStaffAssignment('demo-sub-coordinator-01')).toBeNull();
  });
});
