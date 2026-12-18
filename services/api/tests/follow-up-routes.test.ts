import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ApiErrorSchema,
  ReviewDetailSchema,
  ReviewListSchema,
  ReviewSummarySchema,
  type Campaign,
} from '@poshanpass/domain';
import {
  createLocalDevServer,
  createStaffHttpHandler,
  MemoryPoshanPassRepository,
  REQUIRED_STAFF_SCOPE,
  SAMPLE_SCHOOL_DIR,
  seedFixturesIntoRepository,
} from '../src/index.js';

const schoolId = 'school-demo-01';
const base = `/v1/schools/${schoolId}/follow-ups`;
const summaryPath = `${base}?view=summary`;
const detailPath = `${base}/stu-001`;
const coordinator = 'demo-sub-coordinator-01';
const approver = 'demo-sub-approver-01';
const operator = 'demo-sub-operator-01';
const now = () => '2026-12-18T04:00:00.000Z';
const totals = {
  openStudents: 3, reviewedStudents: 0, overdueStudents: 3, openRepeatStudents: 1,
  closedCampaigns: 2,
  awaitingClosureCount: 0,
  totalAffectedStudents: 3,
  totalMissedPickups: 4,
  repeatMissStudents: 1,
  totalUncollectedGrams: 1700,
};

let repo: MemoryPoshanPassRepository;
let closed: Campaign;

beforeAll(async () => {
  ({ repo } = await createLocalDevServer());
  closed = (await repo.listCampaignsBySchool(schoolId)).items[0]!;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function eventFor(path: string, sub: string | null, scopes = [REQUIRED_STAFF_SCOPE]) {
  const url = new URL(path, 'https://example.test');
  return {
    version: '2.0',
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    queryStringParameters: Object.fromEntries(url.searchParams),
    headers: {},
    requestContext: {
      requestId: 'follow-up-test',
      http: { method: 'GET', path: url.pathname },
      ...(sub ? { authorizer: { jwt: { claims: { sub }, scopes } } } : {}),
    },
  } as unknown as APIGatewayProxyEventV2;
}

async function request(path: string, sub: string | null, status: number, source = repo) {
  const handler = createStaffHttpHandler({ repo: source, now });
  const response = await handler(eventFor(path, sub));
  expect(response.statusCode).toBe(status);
  expect(response.headers?.['cache-control']).toBe('no-store');
  const body: unknown = JSON.parse(response.body!);
  if (status >= 400) {
    expect(ApiErrorSchema.parse(body).requestId).toBe('follow-up-test');
  }
  return body;
}

describe('read-only follow-up views', () => {
  it('serves only school totals to both permitted roles', async () => {
    for (const user of [coordinator, approver]) {
      const body = await request(summaryPath, user, 200);
      expect(body).toEqual({ schoolId, generatedAt: now(), summary: totals });
      expect(ReviewSummarySchema.parse(body)).toEqual(body);
    }
  });

  it('lists compact rows in priority order and reads the school index once per request', async () => {
    const reads = vi.spyOn(repo, 'listCampaignsBySchool');
    const body = await request(base, coordinator, 200);
    const list = ReviewListSchema.parse(body);
    expect(list).toEqual(body);
    expect(list.summary).toEqual(totals);
    expect(list.items.map((row) => row.studentRef)).toEqual(['BV-01', 'BV-02', 'BV-03']);
    expect(list.items[0]).toEqual({
      studentId: 'stu-001',
      studentRef: 'BV-01',
      missedCount: 2,
      uncollectedGrams: 700,
      lastMissedAt: '2026-12-10T08:30:00Z',
      isRepeat: true,
      priority: 'HIGH',
      review: {status:'NEW', mine:false, version:0, dueDate:'2026-01-05', overdue:true, newCount:0},
    });
    expect(JSON.stringify(body)).not.toMatch(
      /history|campaignId|receipt|token|codeDigest|materialCost/i,
    );
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('shows just one student and their two original windows without redemption data', async () => {
    const body = await request(detailPath, coordinator, 200);
    const detail = ReviewDetailSchema.parse(body);
    expect(detail).toEqual(body);
    expect(detail).toMatchObject({
      schoolId,
      generatedAt: now(),
      student: { studentId: 'stu-001', studentRef: 'BV-01', uncollectedGrams: 700 },
    });
    expect(
      detail.student.history.map((h) => [
        h.pickupWindow.endsAt,
        h.approvedWorkingDates.length,
        h.grainGrams,
      ]),
    ).toEqual([
      ['2026-01-05T09:30:00Z', 5, 500],
      ['2026-12-10T08:30:00Z', 2, 200],
    ]);
    expect(JSON.stringify(body)).not.toMatch(
      /BV-02|BV-03|items|receipt|token|codeDigest|derivationCounter|materialCost|cognitoSub/i,
    );
  });

  it('does not disclose whether a student exists when there is no matching missed pickup', async () => {
    const unknown = await request(`${base}/unknown`, coordinator, 404);
    expect(await request(`${base}/stu-004`, coordinator, 404)).toEqual(unknown);
    expect(await request(`${base}/BV-01`, coordinator, 404)).toEqual(unknown);
  });

  it('keeps campaign totals, receipts and audit records unchanged and rejects writes', async () => {
    const history = async () => {
      const { items } = await repo.listCampaignsBySchool(schoolId);
      return Promise.all(
        items.map(async (campaign) => ({
          campaign,
          passes: await repo.listCampaignPasses(campaign.campaignId),
          audit: await repo.listAuditEvents(campaign.campaignId),
        })),
      );
    };
    const before = structuredClone(await history());
    const handler = createStaffHttpHandler({ repo, now });
    for (const path of [base, detailPath, summaryPath]) {
      await request(path, coordinator, 200);
      const write = eventFor(path, coordinator);
      write.requestContext.http.method = 'POST';
      expect((await handler(write)).statusCode).toBe(404);
    }
    expect(await history()).toEqual(before);
  });

  it('distinguishes no history, pending closure and a fully collected campaign', async () => {
    const empty = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(empty, SAMPLE_SCHOOL_DIR);
    expect(await request(base, coordinator, 200, empty)).toMatchObject({
      summary: { closedCampaigns: 0, awaitingClosureCount: 0, totalAffectedStudents: 0 },
      items: [],
    });
    await empty.saveCampaign({ ...closed, state: 'PUBLISHED' });
    expect(await request(summaryPath, approver, 200, empty)).toMatchObject({
      summary: { closedCampaigns: 0, awaitingClosureCount: 1, totalMissedPickups: 0 },
    });
    const passes = await repo.listCampaignPasses(closed.campaignId);
    const last = passes.find((p) => p.state === 'ISSUED')!;
    const collected = passes.map((p) =>
      p !== last
        ? p
        : {
            ...p,
            state: 'COLLECTED' as const,
            receipt: {
              receiptId: 'rcpt-last',
              collectedAt: closed.pickupWindow.startsAt,
              collectedBySub: operator,
              grainGrams: p.grainGrams,
            },
          },
    );
    await empty.saveCampaign({
      ...closed,
      collectedCount: closed.issuedCount,
      collectedGrainGrams: closed.collectedGrainGrams + last.grainGrams,
    });
    vi.spyOn(empty, 'listCampaignPasses').mockResolvedValue(collected);
    expect(await request(base, coordinator, 200, empty)).toMatchObject({
      summary: { closedCampaigns: 1, awaitingClosureCount: 0, totalMissedPickups: 0 },
      items: [],
    });
  });
});

describe('follow-up permissions and errors', () => {
  it('blocks unauthenticated, inactive, wrong-school and disallowed callers before history reads', async () => {
    const reads = vi.spyOn(repo, 'listCampaignsBySchool');
    const active = (await repo.getStaffAssignment(coordinator))!;
    await repo.upsertStaffAssignment({ ...active, cognitoSub: 'inactive', active: false });
    for (const path of [base, summaryPath, detailPath]) {
      await request(path, null, 401);
      await request(path, 'inactive', 403);
      await request(path, operator, 403);
      await request(path.replace(schoolId, 'another-school'), coordinator, 403);
    }
    await request(base, approver, 403);
    await request(detailPath, approver, 403);
    expect(reads).not.toHaveBeenCalled();
  });

  it('checks the campaign district on summary and student views before loading passes', async () => {
    vi.spyOn(repo, 'getCampaign').mockImplementation(async (campaignId) => ({
      ...closed,
      campaignId,
      districtId: 'different',
    }));
    const reads = vi.spyOn(repo, 'listCampaignPasses');
    await request(summaryPath, approver, 403);
    await request(detailPath, coordinator, 403);
    expect(reads).not.toHaveBeenCalled();
  });

  it('enforces the staff scope and disallows local credentials in Lambda', async () => {
    const handler = createStaffHttpHandler({ repo, localAuthMode: true, now });
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'poshanpass-test-staff-api');
    const noScope = await handler(eventFor(base, coordinator, ['openid']));
    expect(noScope.statusCode).toBe(403);
    const local = eventFor(summaryPath, null);
    local.headers.authorization = `Bearer dev:${coordinator}`;
    expect((await handler(local)).statusCode).toBe(401);
  });

  it('rejects malformed IDs, duplicate parameters and unsupported options before reads', async () => {
    const reads = vi.spyOn(repo, 'listCampaignsBySchool');
    for (const suffix of [
      '?view=',
      '?view=other',
      '?view=summary&limit=1',
      '?view=summary&view=summary',
      '?highPriorityMisses=3',
      '/stu-001?view=summary',
      '/%E0%A4%A',
      '/a%2Fb',
      '/%20',
      '/',
    ]) {
      await request(base + suffix, coordinator, 400);
    }
    expect(reads).not.toHaveBeenCalled();
  });

  it('returns a generic summary error without revealing a campaign or publishing partial totals', async () => {
    vi.spyOn(repo, 'listCampaignPasses').mockResolvedValue([]);
    const body = await request(summaryPath, approver, 409);
    expect(body).toEqual({
      code: 'INCONSISTENT_HISTORY',
      requestId: 'follow-up-test',
      message: 'Pickup history is incomplete. Check the school reports.',
    });
    expect(await request(base, coordinator, 409)).toMatchObject({ code: 'INCONSISTENT_HISTORY' });
  });

  it('keeps repository failures distinct from zero misses', async () => {
    vi.spyOn(repo, 'listCampaignsBySchool').mockRejectedValue(new Error('internal DB detail'));
    const body = await request(summaryPath, approver, 500);
    expect(body).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(body)).not.toContain('internal DB detail');
  });
});

it('serves the same follow-up contract over local HTTP', async () => {
  const { server } = await createLocalDevServer();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(now()) });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const get = (path: string, sub: string) =>
      fetch(`http://127.0.0.1:${address.port}${path}`, {
        headers: { authorization: `Bearer dev:${sub}` },
      });
    const summary = await get(summaryPath, approver);
    expect(summary.status).toBe(200);
    expect(summary.headers.get('cache-control')).toBe('no-store');
    expect(await summary.json()).toEqual({ schoolId, generatedAt: now(), summary: totals });
    expect((await get(detailPath, approver)).status).toBe(403);
    expect((await get(detailPath, coordinator)).status).toBe(200);
    expect((await get(base, coordinator)).status).toBe(200);
    expect((await get(summaryPath + '&view=summary', coordinator)).status).toBe(400);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
