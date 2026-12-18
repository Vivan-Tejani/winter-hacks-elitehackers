import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { transitionCampaign, type Campaign, type StaffAssignment } from '@poshanpass/domain';
import { describe, expect, it, vi } from 'vitest';
import { DynamoPoshanPassRepository } from '../src/repos/dynamoRepo.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';

const draft: Campaign = {
  campaignId: 'camp-edit',
  schoolId: 'school-demo-01',
  districtId: 'dist-demo-sim-01',
  state: 'DRAFT',
  version: 3,
  pickupSite: { siteId: 'site-hall-01', label: 'Demo Hall', instructions: 'Main entrance.' },
  pickupWindow: {
    startsAt: '2026-12-19T03:30:00Z',
    endsAt: '2026-12-19T07:30:00Z',
    timezone: 'Asia/Kolkata',
  },
  issuedCount: 0,
  collectedCount: 0,
  collectedGrainGrams: 0,
};
const edit = { campaign: { ...draft, version: 4 }, expectedVersion: 3 };

describe('saving an edited draft', () => {
  it('replaces the draft, but never one submitted or edited in the meantime', async () => {
    const repo = new MemoryPoshanPassRepository();
    await repo.saveCampaign(draft);
    await repo.updateDraftCampaign(edit);
    expect((await repo.getCampaign('camp-edit'))?.version).toBe(4);
    await expect(repo.updateDraftCampaign(edit)).rejects.toMatchObject({ code: 'STALE_VERSION' });

    await repo.saveCampaign({ ...draft, state: 'IN_REVIEW' });
    await expect(repo.updateDraftCampaign(edit)).rejects.toMatchObject({ code: 'STALE_VERSION' });
    expect((await repo.getCampaign('camp-edit'))?.state).toBe('IN_REVIEW');
  });

  it('uses a conditional DynamoDB update', async () => {
    const repo = new DynamoPoshanPassRepository(
      'table',
      new DynamoDBClient({ region: 'ap-south-1' }),
    );
    const send = vi.fn().mockResolvedValue({});
    (repo as unknown as { doc: { send: typeof send } }).doc = { send };
    await repo.updateDraftCampaign(edit);
    expect(send.mock.calls[0]![0].input).toMatchObject({
      ConditionExpression:
        'attribute_exists(PK) AND #data.#state = :draft AND #data.#ver = :expectedVersion',
      ExpressionAttributeValues: { ':draft': 'DRAFT', ':expectedVersion': 3 },
    });
    send.mockRejectedValue(
      Object.assign(new Error('failed'), { name: 'ConditionalCheckFailedException' }),
    );
    await expect(repo.updateDraftCampaign(edit)).rejects.toMatchObject({ code: 'STALE_VERSION' });
  });
});

describe('closing a campaign', () => {
  const approver: StaffAssignment = {
    cognitoSub: 'demo-sub-approver-01',
    role: 'APPROVER',
    districtId: 'dist-demo-sim-01',
    schoolId: 'school-demo-01',
    displayRoleLabel: 'Approver',
    active: true,
  };
  const close = (nowUtc: string) =>
    transitionCampaign({
      campaign: { ...draft, state: 'PUBLISHED' },
      actor: approver,
      action: 'close',
      expectedVersion: 3,
      nowUtc,
    });

  it('is blocked until the pickup window ends', () => {
    expect(() => close('2026-12-19T07:29:59Z')).toThrow(/after its pickup window ends/);
    expect(close('2026-12-19T07:30:00Z').campaign.state).toBe('CLOSED');
  });
});
