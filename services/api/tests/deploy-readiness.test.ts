import { readFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { TextractClient } from '@aws-sdk/client-textract';
import type { Campaign } from '@poshanpass/domain';
import { DynamoNoticeOcrStore } from '@poshanpass/ocr';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { AwsTextractStarter } from '../src/adapters/awsAdapters.js';
import { MemoryDocumentStorage } from '../src/adapters/memoryAdapters.js';
import { DynamoPoshanPassRepository } from '../src/repos/dynamoRepo.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';
import type { StoredFileRecord } from '../src/repos/types.js';
import { createStaffHttpHandler } from '../src/routes/router.js';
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

describe('starting a live Textract job', () => {
  const ids = {
    schoolId: 'school-demo-01',
    noticeId: 'notice-3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    attemptId: 'att-9b2d7c1e-5a64-4c1b-8f1e-7d3a2b6c4e10',
  };

  it('sends a job tag and request token within the limits AWS enforces', async () => {
    const send = vi.fn().mockResolvedValue({ JobId: 'job-1' });
    const starter = new AwsTextractStarter('bucket', 'topic', 'role', {
      send,
    } as unknown as TextractClient);
    await starter.startTextDetection({ key: 'k', versionId: 'v', attempt: ids });

    const { JobTag, ClientRequestToken } = send.mock.calls[0]![0].input;
    expect(JobTag).toMatch(/^[a-zA-Z0-9_.:-]{1,64}$/);
    expect(ClientRequestToken).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it('finds the notice again from the tag alone', async () => {
    const table = new Map<string, Record<string, unknown>>();
    const key = (k: { PK: string; SK: string }) => `${k.PK}/${k.SK}`;
    const send = vi.fn(async ({ input }) => {
      if (input.Key) return { Item: table.get(key(input.Key)) };
      for (const { Put } of input.TransactItems) table.set(key(Put.Item), Put.Item);
      return {};
    });
    const client = new DynamoDBClient({ region: 'ap-south-1' });
    const repo = new DynamoPoshanPassRepository('table', client);
    const store = new DynamoNoticeOcrStore('table', client);
    for (const target of [repo, store]) {
      (target as unknown as { doc: { send: typeof send } }).doc = { send };
    }

    await repo.saveNoticeAndAttempt(
      {
        noticeId: ids.noticeId,
        schoolId: ids.schoolId,
        fileId: 'file-1',
        s3VersionId: 'v',
        status: 'PENDING_OCR',
        issuer: 'Pending review',
        orderReference: 'Pending review',
        confirmedDates: [],
        coveredBands: [],
        updatedAt: '2026-12-18T00:00:00Z',
        currentAttemptId: ids.attemptId,
      },
      { ...ids, status: 'PENDING', updatedAt: '2026-12-18T00:00:00Z' },
    );

    expect(await store.getAttemptByTag(ids.attemptId)).toMatchObject({
      attempt: ids,
      noticeStatus: 'PENDING_OCR',
      currentAttemptId: ids.attemptId,
    });
    expect(await store.getAttemptByTag('someone-elses-job')).toBeNull();
  });
});

describe('when Textract refuses to start', () => {
  const startNotice = async (bytes: Uint8Array) => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    const storage = new MemoryDocumentStorage();
    const s3VersionId = storage.putObject('k', bytes);
    await repo.createFile({
      fileId: 'file-1',
      schoolId: 'school-demo-01',
      purpose: 'CLOSURE_NOTICE',
      contentType: 'application/pdf',
      s3Key: 'k',
      s3VersionId,
      status: 'READY',
      createdAt: '2026-12-18T00:00:00Z',
    } as StoredFileRecord);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createStaffHttpHandler({
      repo,
      storage,
      localAuthMode: true,
      textractStarter: {
        async startTextDetection() {
          throw Object.assign(new Error('Not subscribed'), {
            name: 'SubscriptionRequiredException',
            $metadata: {},
          });
        },
      },
    });

    const res = await handler({
      rawPath: '/v1/notices',
      headers: { authorization: 'Bearer dev:demo-sub-coordinator-01' },
      requestContext: { requestId: 'req-1', http: { method: 'POST' } },
      body: JSON.stringify({ fileId: 'file-1' }),
      isBase64Encoded: false,
    } as unknown as APIGatewayProxyEventV2);

    const reasons = logged.mock.calls;
    logged.mockRestore();
    return { res, reasons };
  };

  it('logs the reason and lets the coordinator type the details of a scan', async () => {
    const { res, reasons } = await startNotice(new TextEncoder().encode('%PDF-1.4 no text here'));
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body!)).toMatchObject({
      notice: { status: 'OCR_FAILED' },
      attempt: { status: 'FAILED', errorCode: 'TEXTRACT_NOT_STARTED:SubscriptionRequiredException' },
    });
    expect(reasons).toContainEqual([
      'Textract did not start',
      expect.objectContaining({ requestId: 'req-1', message: 'Not subscribed' }),
    ]);
  });

  it('reads a digital PDF from its own text instead', async () => {
    const { res } = await startNotice(
      readFileSync(
        new URL('../../../apps/web/public/samples/sample-closure-notice.pdf', import.meta.url),
      ),
    );
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body!)).toMatchObject({
      notice: {
        status: 'OCR_READY',
        suggestions: {
          orderReference: { value: 'CHD/EDU/2026-27/418', verified: false },
          closureCause: 'COLD_WAVE',
          suggestedDates: ['2026-12-21', '2026-12-22', '2026-12-23'],
          coveredBands: { value: ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'] },
        },
      },
      attempt: { status: 'SUCCEEDED', jobId: 'pdf-text' },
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
