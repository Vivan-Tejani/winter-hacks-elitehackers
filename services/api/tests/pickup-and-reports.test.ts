import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  ApprovalOrderSchema,
  calculateCampaignAllocation,
  NoticeRecordSchema,
  PolicyVersionSchema,
  type Campaign,
} from '@poshanpass/domain';
import {
  createFamilyHttpHandler,
  createStaffHttpHandler,
  escapeCsvCell,
  MemoryPoshanPassRepository,
  MemoryTokenSecret,
  REQUIRED_STAFF_SCOPE,
  seedFixturesIntoRepository,
  type CampaignReconciliationReport,
} from '../src/index.js';

function loadFixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../../../fixtures', name), 'utf8'),
  ) as T;
}

function makeStaffEvent(
  method: string,
  path: string,
  sub: string,
  options: { body?: unknown; headers?: Record<string, string>; query?: Record<string, string> } = {},
): APIGatewayProxyEventV2 {
  const requestContext: APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: { jwt: { claims: Record<string, unknown>; scopes: string[] } };
  } = {
    accountId: '123456789012',
    apiId: 'api-id',
    domainName: 'api.example.com',
    domainPrefix: 'api',
    http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'vitest' },
    requestId: 'req-p6',
    routeKey: '$default',
    stage: '$default',
    time: '2026-12-19T05:00:00Z',
    timeEpoch: 1,
    authorizer: { jwt: { claims: { sub }, scopes: [REQUIRED_STAFF_SCOPE] } },
  };
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
    ...(options.query ? { queryStringParameters: options.query } : {}),
    requestContext,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    isBase64Encoded: false,
  };
}

async function setupPublishedCampaign(nowIsoRef: { value: string }) {
  const repo = new MemoryPoshanPassRepository();
  await seedFixturesIntoRepository(repo);
  const tokenSecret = new MemoryTokenSecret('phase6-test-secret');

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

  const approved: Campaign = {
    campaignId: 'camp-p6-1',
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
  await repo.saveCampaign(approved);

  const staffHandler = createStaffHttpHandler({
    repo,
    tokenSecret,
    sms: { mode: 'simulate', key: tokenSecret },
    now: () => nowIsoRef.value,
  });

  const pubRes = await staffHandler(
    makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/actions/publish', 'demo-sub-coordinator-01', {
      body: { expectedVersion: 3 },
    }),
  );
  if (pubRes.statusCode !== 200) {
    throw new Error(`Publish failed in test setup: ${pubRes.body}`);
  }

  const passesRes = await staffHandler(
    makeStaffEvent('GET', '/v1/campaigns/camp-p6-1/passes', 'demo-sub-coordinator-01'),
  );
  const previews = JSON.parse(passesRes.body!).items as Array<{
    studentRef: string;
    grainGrams: number;
    groupedCode: string;
    passPath: string;
  }>;

  return { repo, tokenSecret, staffHandler, previews };
}

describe('Phase 6 pickup redemption, idempotency, rate limits, and reconciliation', () => {
  it('enforces window boundaries, operator scope, concurrent duplicate rejection, idempotent replay, and key tampering', async () => {
    const nowRef = { value: '2026-12-19T03:00:00Z' }; // Before 03:30 opening
    const { repo, staffHandler, previews } = await setupPublishedCampaign(nowRef);
    const opSub = 'demo-sub-operator-01';
    const pass0 = previews[0]!;
    const pass1 = previews[1]!;

    // Before opening -> lookup succeeds (canRedeem=false), redeem fails 409
    const earlyLookup = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/lookup', opSub, {
        body: { code: pass0.groupedCode },
      }),
    );
    expect(earlyLookup.statusCode).toBe(200);
    expect(JSON.parse(earlyLookup.body!).canRedeem).toBe(false);

    const earlyRedeem = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
        headers: { 'Idempotency-Key': 'idem-key-early-001' },
        body: { code: pass0.groupedCode },
      }),
    );
    expect(earlyRedeem.statusCode).toBe(409);

    // At exact closing instant (07:30:00Z) -> rejected
    nowRef.value = '2026-12-19T07:30:00Z';
    const closingRedeem = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
        headers: { 'Idempotency-Key': 'idem-key-close-001' },
        body: { code: pass0.groupedCode },
      }),
    );
    expect(closingRedeem.statusCode).toBe(409);

    // Inside pickup window
    nowRef.value = '2026-12-19T05:00:00Z';

    // Wrong pickup site operator blocked (403)
    await repo.upsertStaffAssignment({
      cognitoSub: 'other-site-op',
      role: 'OPERATOR',
      districtId: 'dist-demo-sim-01',
      schoolId: 'school-demo-01',
      pickupSiteId: 'site-other-99',
      displayRoleLabel: 'Other Site Op',
      active: true,
    });
    const wrongSite = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/lookup', 'other-site-op', {
        body: { code: pass0.groupedCode },
      }),
    );
    expect(wrongSite.statusCode).toBe(403);

    const schoolId = (await repo.getCampaign('camp-p6-1'))!.schoolId;
    expect(await repo.sms.recent(schoolId)).toEqual([]);
    // Race two simultaneous redemptions with distinct keys on pass0 -> exactly 1 wins
    const [r1, r2] = await Promise.all([
      staffHandler(
        makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
          headers: { 'Idempotency-Key': 'idem-race-key-0001' },
          body: { code: pass0.groupedCode },
        }),
      ),
      staffHandler(
        makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
          headers: { 'Idempotency-Key': 'idem-race-key-0002' },
          body: { code: pass0.groupedCode },
        }),
      ),
    ]);
    const statuses = [r1.statusCode, r2.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

    const winnerKey = r1.statusCode === 200 ? 'idem-race-key-0001' : 'idem-race-key-0002';
    const winnerReceiptId = JSON.parse((r1.statusCode === 200 ? r1 : r2).body!).receipt
      .receiptId as string;

    // Network retry with the winning key returns the exact same receipt idempotently
    const replay = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
        headers: { 'Idempotency-Key': winnerKey },
        body: { code: pass0.groupedCode },
      }),
    );
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.body!).idempotentReplay).toBe(true);
    expect(JSON.parse(replay.body!).receipt.receiptId).toBe(winnerReceiptId);
    expect(await repo.sms.recent(schoolId)).toEqual([
      expect.objectContaining({ source: 'campaign', receiptId: winnerReceiptId }),
    ]);

    // Tampering: reusing winnerKey with pass1's code fails with 409
    const tampered = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
        headers: { 'Idempotency-Key': winnerKey },
        body: { code: pass1.groupedCode },
      }),
    );
    expect(tampered.statusCode).toBe(409);
  });

  it('enforces 30/min operator rate limit, reconciles reports/CSV without credentials, and preserves collected receipts on cancel', async () => {
    const nowRef = { value: '2026-12-19T05:10:00Z' };
    const { repo, tokenSecret, staffHandler, previews } = await setupPublishedCampaign(nowRef);
    const opSub = 'demo-sub-operator-01';
    const coordSub = 'demo-sub-coordinator-01';
    const approverSub = 'demo-sub-approver-01';

    // Redeem pass 0
    const redeem0 = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/redeem', opSub, {
        headers: { 'Idempotency-Key': 'idem-p6-collect-001' },
        body: { code: previews[0]!.groupedCode },
      }),
    );
    expect(redeem0.statusCode).toBe(200);

    // Cancel campaign after 1 collection -> keeps dates reserved, stops further pickups
    const cancelRes = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/actions/cancel', approverSub, {
        body: { expectedVersion: 4, reason: 'Weather alert' },
      }),
    );
    expect(cancelRes.statusCode).toBe(200);
    expect(JSON.parse(cancelRes.body!).releaseReservedDates).toBe(false);

    // Family pass 0 still displays COLLECTED receipt even after cancellation
    const familyHandler = createFamilyHttpHandler({
      repo,
      tokenSecret,
      nowMs: () => Date.parse(nowRef.value),
    });
    const famToken0 = previews[0]!.passPath.replace('/pass#', '');
    const famRes0 = await familyHandler({
      version: '2.0',
      routeKey: '$default',
      rawPath: '/v1/family/pass',
      rawQueryString: '',
      headers: { 'content-type': 'application/json' },
      requestContext: {
        accountId: '1',
        apiId: '1',
        domainName: 'a',
        domainPrefix: 'a',
        http: { method: 'POST', path: '/v1/family/pass', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 't' },
        requestId: 'rf',
        routeKey: '$default',
        stage: '$default',
        time: nowRef.value,
        timeEpoch: 1,
      },
      body: JSON.stringify({ token: famToken0 }),
      isBase64Encoded: false,
    });
    expect(famRes0.statusCode).toBe(200);
    expect(JSON.parse(famRes0.body!).status).toBe('COLLECTED');
    expect(JSON.parse(famRes0.body!).pickupCode).toBeUndefined();

    // JSON report reconciles totals and exposes no credentials
    const reportRes = await staffHandler(
      makeStaffEvent('GET', '/v1/campaigns/camp-p6-1/report', coordSub, {
        query: { format: 'json' },
      }),
    );
    expect(reportRes.statusCode).toBe(200);
    const report = JSON.parse(reportRes.body!) as CampaignReconciliationReport;
    expect(report.totals.issuedCount).toBe(7);
    expect(report.totals.collectedCount).toBe(1);
    expect(report.totals.uncollectedCount).toBe(6);
    expect(report.totals.plannedGrainGrams).toBe(2550);
    expect(report.totals.collectedGrainGrams).toBe(previews[0]!.grainGrams);
    expect(report.totals.uncollectedGrainGrams).toBe(2550 - previews[0]!.grainGrams);
    expect(report.uncollectedReasons.CANCELLED).toBe(6);

    const rawReportText = reportRes.body!;
    expect(rawReportText).not.toContain(previews[0]!.groupedCode.replace(/\s+/g, ''));
    expect(rawReportText).not.toContain(famToken0);

    // CSV escapes spreadsheet formulas and quotes fields
    expect(escapeCsvCell('=CMD()')).toBe('"\'=CMD()"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    const csvRes = await staffHandler(
      makeStaffEvent('GET', '/v1/campaigns/camp-p6-1/report', coordSub, {
        query: { format: 'csv' },
      }),
    );
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers?.['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('"COLLECTED"');
    expect(csvRes.body).toContain('"CANCELLED"');

    // Rate limit: 30 attempts allowed per UTC minute, 31st returns 429
    nowRef.value = '2026-12-19T06:00:00Z';
    for (let i = 0; i < 30; i += 1) {
      const res = await staffHandler(
        makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/lookup', opSub, {
          body: { code: previews[1]!.groupedCode },
        }),
      );
      expect(res.statusCode).toBe(200);
    }
    const overLimit = await staffHandler(
      makeStaffEvent('POST', '/v1/campaigns/camp-p6-1/pickup/lookup', opSub, {
        body: { code: previews[1]!.groupedCode },
      }),
    );
    expect(overLimit.statusCode).toBe(429);
  });
});
