import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  calculateCampaignAllocation,
  NoticeRecordSchema,
  PolicyVersionSchema,
  ApprovalOrderSchema,
  type Campaign,
} from '@poshanpass/domain';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createFamilyHttpHandler,
  createStaffHttpHandler,
  digitsToHindiWords,
  generateCampaignPassEntries,
  MemoryAudioSynthesisAdapter,
  MemoryPoshanPassRepository,
  MemoryTokenSecret,
  REQUIRED_STAFF_SCOPE,
  seedFixturesIntoRepository,
  signFamilyToken,
  verifyFamilyToken,
} from '../src/index.js';

function loadFixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../../../fixtures', name), 'utf8'),
  ) as T;
}

function makeStaffEvent(method: string, path: string, sub: string, body?: unknown): APIGatewayProxyEventV2 {
  const requestContext: APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: { jwt: { claims: Record<string, unknown>; scopes: string[] } };
  } = {
    accountId: '123456789012',
    apiId: 'api-id',
    domainName: 'api.example.com',
    domainPrefix: 'api',
    http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'vitest' },
    requestId: 'req-p5',
    routeKey: '$default',
    stage: '$default',
    time: '2026-12-18T00:00:00Z',
    timeEpoch: 1,
    authorizer: { jwt: { claims: { sub }, scopes: [REQUIRED_STAFF_SCOPE] } },
  };
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    requestContext,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    isBase64Encoded: false,
  };
}

function makeFamilyEvent(path: string, body: unknown): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    requestContext: {
      accountId: '123',
      apiId: 'api',
      domainName: 'api.example.com',
      domainPrefix: 'api',
      http: { method: 'POST', path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'vitest' },
      requestId: 'req-fam',
      routeKey: '$default',
      stage: '$default',
      time: '2026-12-18T00:00:00Z',
      timeEpoch: 1,
    },
    body: JSON.stringify(body),
    isBase64Encoded: false,
  };
}

describe('Phase 5 atomic publish, delivery previews, family tokens, and Hindi audio', () => {
  it('generates deterministic unique 10-digit codes and verifies signed family tokens', () => {
    const secret = 'test-secret-key-123456';
    const allocations = Array.from({ length: 80 }, (_, i) => ({
      studentId: `stu-${String(i + 1).padStart(3, '0')}`,
      studentRef: `SYN-${i + 1}`,
      grade: 'I' as const,
      band: 'PRIMARY' as const,
      grainGrams: 300,
      materialCostPaise: 2034,
    }));

    const run1 = generateCampaignPassEntries({ secret, campaignId: 'camp-1', allocations });
    const run2 = generateCampaignPassEntries({ secret, campaignId: 'camp-1', allocations });

    expect(run1).toHaveLength(80);
    expect(new Set(run1.map((p) => p.code)).size).toBe(80);
    expect(new Set(run1.map((p) => p.codeDigest)).size).toBe(80);
    expect(run1).toEqual(run2);
    expect(digitsToHindiWords('019')).toBe('शून्य, एक, नौ');

    const { token, expiresAtEpochSeconds } = signFamilyToken({
      secret,
      campaignId: 'camp-1',
      codeDigest: run1[0]!.codeDigest,
      pickupWindowEndsAtIso: '2026-12-19T07:30:00Z',
    });

    const verified = verifyFamilyToken({
      secret,
      token,
      nowEpochSeconds: expiresAtEpochSeconds - 10,
    });
    expect(verified.cid).toBe('camp-1');
    expect(verified.pid).toBe(run1[0]!.codeDigest);

    // Tampered token rejected
    expect(() =>
      verifyFamilyToken({ secret, token: `${token.slice(0, -1)}X` }),
    ).toThrow(/not available/);

    // Expired token rejected
    expect(() =>
      verifyFamilyToken({ secret, token, nowEpochSeconds: expiresAtEpochSeconds + 1 }),
    ).toThrow(/expired/);
  });

  it('publishes atomically, handles retries idempotently, and serves family pass & Hindi audio', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    const tokenSecret = new MemoryTokenSecret('unit-test-hmac-secret');
    const audio = new MemoryAudioSynthesisAdapter();

    const school = (await repo.getSchool('school-demo-01'))!;
    const roster = await repo.listRoster('school-demo-01');
    const notice = NoticeRecordSchema.parse(loadFixture('closure-notice.json'));
    const approval = ApprovalOrderSchema.parse(loadFixture('approval-order.json'));
    const policy = PolicyVersionSchema.parse(loadFixture('policy-v1.json'));
    await repo.saveNoticeAndAttempt(notice);
    await repo.saveApprovalOrder(approval);

    const { snapshot } = calculateCampaignAllocation({
      school,
      roster,
      notice,
      approval,
      policy,
      selectedDates: ['2026-01-19', '2026-01-20', '2026-01-21'],
      selectedBands: ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'],
    });

    const approvedCampaign: Campaign = {
      campaignId: 'camp-pub-1',
      schoolId: school.schoolId,
      districtId: school.districtId,
      state: 'APPROVED',
      version: 3,
      pickupSite: school.pickupSites[0]!,
      pickupWindow: {
        startsAt: '2026-12-19T03:30:00Z',
        endsAt: '2026-12-19T07:30:00Z',
        timezone: 'Asia/Kolkata',
      },
      snapshot,
      submittedBySub: 'demo-sub-coordinator-01',
      approvedBySub: 'demo-sub-approver-01',
      issuedCount: 0,
      collectedCount: 0,
      collectedGrainGrams: 0,
    };
    await repo.saveCampaign(approvedCampaign);

    const staffHandler = createStaffHttpHandler({ repo, tokenSecret });
    const coordSub = 'demo-sub-coordinator-01';
    const approverSub = 'demo-sub-approver-01';

    // Approver cannot publish
    const approverPublish = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-pub-1/actions/publish', approverSub, {
        expectedVersion: 3,
      }),
    );
    expect(approverPublish.statusCode).toBe(403);

    // Occupy the original shipment with another approved campaign at the same site.
    const siteId = approvedCampaign.pickupSite.siteId;
    await repo.saveCampaign({ ...approvedCampaign, campaignId: 'other-approved' });
    await repo.publishCampaignWithPasses({
      campaign: { ...approvedCampaign, campaignId: 'other-approved', state: 'PUBLISHED', version: 4 },
      expectedVersion: 3,
      passes: [],
      audit: { auditId: 'other-audit', campaignId: 'other-approved', action: 'publish',
        actorSub: coordSub, version: 4, timestamp: '2026-12-18T00:00:00Z' },
      stock: { schoolId: school.schoolId, siteId, kind: 'reserve', grams: 100_000 },
    });
    const publishEvent = makeStaffEvent('POST', '/v1/campaigns/camp-pub-1/actions/publish', coordSub, {
      expectedVersion: 3,
    });
    const shortage = await staffHandler(publishEvent);
    expect(shortage.statusCode).toBe(409);
    expect(JSON.parse(shortage.body!).code).toBe('INSUFFICIENT_STOCK');
    expect(await repo.listCampaignPasses('camp-pub-1')).toEqual([]);
    expect((await repo.getCampaign('camp-pub-1'))?.state).toBe('APPROVED');

    const shipment = { siteId, grams: snapshot.totalPlannedGrainGrams, reference: 'DEMO-TOPUP-01',
      requestId: 'ea378f11-8862-4276-aac1-7a1f0045cb83' };
    expect((await staffHandler(makeStaffEvent('POST', '/v1/stock', approverSub, shipment))).statusCode).toBe(403);
    const delivery = makeStaffEvent('POST', '/v1/stock', coordSub, shipment);
    expect((await staffHandler(delivery)).statusCode).toBe(200);
    expect((await staffHandler(delivery)).statusCode).toBe(200);
    expect((await staffHandler(makeStaffEvent('POST', '/v1/stock', coordSub, {
      ...shipment, requestId: 'ea378f11-8862-4276-aac1-7a1f0045cb84',
    }))).statusCode).toBe(409);
    expect((await repo.getStock(school.schoolId, siteId)).availableGrams).toBe(snapshot.totalPlannedGrainGrams);

    // Coordinator publishes atomically
    const pub1 = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-pub-1/actions/publish', coordSub, {
        expectedVersion: 3,
      }),
    );
    expect(pub1.statusCode).toBe(200);
    const pub1Body = JSON.parse(pub1.body!) as { campaign: Campaign; idempotentReplay: boolean };
    expect(pub1Body.campaign.state).toBe('PUBLISHED');
    expect(pub1Body.campaign.issuedCount).toBe(7);
    expect(pub1Body.idempotentReplay).toBe(false);

    // Lost-response retry with pre-publish version 3 returns same published result idempotently
    const pubRetry = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-pub-1/actions/publish', coordSub, {
        expectedVersion: 3,
      }),
    );
    expect(pubRetry.statusCode).toBe(200);
    expect(JSON.parse(pubRetry.body!).idempotentReplay).toBe(true);
    expect(await repo.listCampaignPasses('camp-pub-1')).toHaveLength(7);
    expect(await repo.getStock(school.schoolId, siteId)).toEqual({
      availableGrams: 0, reservedGrams: 100_000 + snapshot.totalPlannedGrainGrams, distributedGrams: 0,
    });

    // Only coordinator can read /passes delivery previews
    const approverPreviews = await staffHandler(
      makeStaffEvent('GET', '/v1/campaigns/camp-pub-1/passes', approverSub),
    );
    expect(approverPreviews.statusCode).toBe(403);

    const previewsRes = await staffHandler(
      makeStaffEvent('GET', '/v1/campaigns/camp-pub-1/passes', coordSub),
    );
    expect(previewsRes.statusCode).toBe(200);
    const previews = JSON.parse(previewsRes.body!).items as Array<{
      previewLabel: string;
      passPath: string;
      grainGrams: number;
      groupedCode: string;
    }>;
    expect(previews).toHaveLength(7);
    expect(previews[0]?.previewLabel).toBe('Demo delivery preview');

    const token = previews[0]!.passPath.replace('/pass#', '');

    // Family handler during OPEN pickup window
    const openNowMs = Date.parse('2026-12-19T05:00:00Z');
    const familyHandler = createFamilyHttpHandler({
      repo,
      tokenSecret,
      audio,
      nowMs: () => openNowMs,
    });

    const passRes = await familyHandler(makeFamilyEvent('/v1/family/pass', { token }));
    expect(passRes.statusCode).toBe(200);
    expect(passRes.headers?.['cache-control']).toBe('no-store');
    const passBody = JSON.parse(passRes.body!) as {
      status: string;
      grainGrams: number;
      pickupCode?: string;
      hindiText: string;
    };
    expect(passBody.status).toBe('OPEN');
    expect(passBody.pickupCode).toMatch(/^\d{10}$/);
    expect(passBody.hindiText).toContain(String(passBody.grainGrams));

    // Hindi audio synthesis & cache hit on second call
    const audio1 = await familyHandler(makeFamilyEvent('/v1/family/audio', { token }));
    expect(audio1.statusCode).toBe(200);
    expect(audio1.headers?.['cache-control']).toBe('no-store');
    expect(JSON.parse(audio1.body!).cacheHit).toBe(false);

    const audio2 = await familyHandler(makeFamilyEvent('/v1/family/audio', { token }));
    expect(audio2.statusCode).toBe(200);
    expect(JSON.parse(audio2.body!).cacheHit).toBe(true);

    // After pickup window ends, code is hidden
    const endedHandler = createFamilyHttpHandler({
      repo,
      tokenSecret,
      audio,
      nowMs: () => Date.parse('2026-12-19T09:00:00Z'),
    });
    const endedPass = await endedHandler(makeFamilyEvent('/v1/family/pass', { token }));
    expect(endedPass.statusCode).toBe(200);
    const endedBody = JSON.parse(endedPass.body!) as { status: string; pickupCode?: string };
    expect(endedBody.status).toBe('ENDED');
    expect(endedBody.pickupCode).toBeUndefined();
  });
});
