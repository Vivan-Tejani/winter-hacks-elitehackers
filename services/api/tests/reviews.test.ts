import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { it, expect, vi } from 'vitest';
import {
  createLocalDevServer,
  createStaffHttpHandler,
  DynamoPoshanPassRepository,
  Keys,
} from '../src/index.js';

const school = 'school-demo-01',
  student = 'stu-001';
const base = '/v1/schools/' + school + '/follow-ups';
const detail = base + '/' + student;
const coordinator = 'demo-sub-coordinator-01';
async function setup() {
  const { repo } = await createLocalDevServer();
  let time = '2026-12-18T04:00:00Z';
  const handler = createStaffHttpHandler({ repo, localAuthMode: true, now: () => time });
  async function send(path: string, body?: unknown, key = 'review-test-01', sub = coordinator) {
    const event = {
      rawPath: path,
      rawQueryString: '',
      headers: { authorization: 'Bearer dev:' + sub, 'idempotency-key': key },
      body: JSON.stringify(body),
      requestContext: { requestId: 'review-test', http: { method: body ? 'POST' : 'GET', path } },
    } as unknown as APIGatewayProxyEventV2;
    const res = await handler(event);
    expect(res.headers?.['cache-control']).toBe('no-store');
    return { status: res.statusCode, body: JSON.parse(res.body!) };
  }
  const history = (await send(detail)).body.student.history;
  const seenCampaignIds = history.map((h: { campaignId: string }) => h.campaignId);
  const start = { action: 'START', expectedVersion: 0, seenCampaignIds };
  const attempt = {
    action: 'ATTEMPT',
    expectedVersion: 1,
    seenCampaignIds,
    reason: 'UNKNOWN',
    dueDate: '2026-12-19',
  };
  const finish = {
    action: 'COMPLETE',
    expectedVersion: 2,
    seenCampaignIds,
    outcome: 'UNREACHABLE',
  };
  const post = (body: unknown, key?: string, sub?: string) =>
    send(detail + '/actions', body, key, sub);
  return {
    repo,
    send,
    post,
    start,
    attempt,
    finish,
    advance: () => {
      time = '2026-12-20T03:00:00Z';
    },
  };
}

it('persists a review without changing a campaign or pass and replays an old response exactly once', async () => {
  const { repo, send, post, start, attempt, finish, advance } = await setup();
  const snapshot = async () =>
    Promise.all(
      (await repo.listCampaignsBySchool(school)).items.map(async (c) => [
        c,
        await repo.listCampaignPasses(c.campaignId),
        await repo.listAuditEvents(c.campaignId),
      ]),
    );
  const before = structuredClone(await snapshot());
  expect(await repo.listReviews(school)).toEqual([]);
  const first = await post(start);
  expect(first.status).toBe(200);
  expect((await post(attempt, 'attempt-key')).status).toBe(200);
  advance();
  const queue = (await send(base)).body;
  expect(queue.summary.overdueStudents).toBe(3);
  expect(queue.items.find((row: {studentId:string})=>row.studentId===student).review.overdue).toBe(true);
  expect((await post(finish, 'complete-key')).status).toBe(200);
  expect(await post(start)).toEqual(first);
  const result = (await send(detail)).body;
  expect(result.review).toMatchObject({ status: 'REVIEWED', version: 3 });
  expect(result.activity.map((a: { action: string }) => a.action)).toEqual([
    'START',
    'ATTEMPT',
    'COMPLETE',
  ]);
  expect(JSON.stringify(result)).not.toMatch(/fingerprint|demo-sub|attempt-key/);
  expect((await send(base)).body.summary).toMatchObject({
    openStudents: 2,
    openRepeatStudents: 0,
    reviewedStudents: 1,
    totalMissedPickups: 4,
    totalUncollectedGrams: 1700,
  });
  expect(await snapshot()).toEqual(before);
});
it('rejects wrong roles, schools, keys, unseen windows and extra fields without saving', async () => {
  const { repo, send, post, start } = await setup();
  for (const role of ['approver', 'operator'])
    expect((await post(start, 'review-key', 'demo-sub-' + role + '-01')).status).toBe(403);
  expect((await send(detail.replace(school, 'other') + '/actions', start)).status).toBe(403);
  expect((await post(start, '')).status).toBe(400);
  expect((await post({ ...start, owner: 'someone' })).status).toBe(400);
  expect((await post({ ...start, seenCampaignIds: ['different'] })).body.code).toBe(
    'STALE_VERSION',
  );
  expect(await repo.listReviews(school)).toEqual([]);
});
it('handles racing retries and rejects competing edits, including conflicting reuse of the same key', async () => {
  const { post, repo, start, attempt } = await setup();
  const retries = await Promise.all([post(start), post(start)]);
  expect(retries.map((r) => r.status)).toEqual([200, 200]);
  const edits = await Promise.all([
    post(attempt, 'same-key'),
    post({ ...attempt, reason: 'TIMING' }, 'same-key'),
  ]);
  expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await repo.listReviewEvents(school, student)).toHaveLength(2);
});
it('paginates consistent DynamoDB reads and puts the version check and immutable event in one transaction', async () => {
  const { post, start, repo, attempt } = await setup();
  await post(start);
  await post(attempt);
  const record = (await repo.getReview(school, student))!;
  const event = (await repo.getReviewEvent(school, student, 2))!;
  const table = new DynamoPoshanPassRepository(
    'test',
    new DynamoDBClient({ region: 'ap-south-1' }),
  );
  const send = vi
    .fn()
    .mockResolvedValueOnce({ LastEvaluatedKey: { PK: 'next' } })
    .mockResolvedValueOnce({ Items: [{ data: record }] })
    .mockResolvedValueOnce({});
  (table as unknown as { doc: unknown }).doc = { send };
  expect(await table.listReviews(school)).toEqual([record]);
  expect(send.mock.calls[1]![0].input).toMatchObject({
    ConsistentRead: true,
    ExclusiveStartKey: { PK: 'next' },
  });
  expect(await table.saveReview(school, record, event)).toBe(true);
  const writes = send.mock.calls[2]![0].input.TransactItems;
  expect(writes[0].Put.ExpressionAttributeValues).toEqual({ ':expected': 1 });
  expect(writes[1].Put.ConditionExpression).toBe('attribute_not_exists(PK)');
  expect(Keys.reviewEvent(school, 'a#b', 3).SK.startsWith(Keys.reviewEvent(school, 'a').SK)).toBe(
    false,
  );
  send.mockRejectedValueOnce({
    name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
  });
  expect(await table.saveReview(school, record, event)).toBe(false);
});

it('reopens a completed review only when another closed missed window enters the report', async () => {
  const { repo, send, post, start, finish } = await setup();
  const page = await repo.listCampaignsBySchool(school);
  const jan = page.items.find((c) => c.pickupWindow.endsAt.startsWith('2026-01'))!;
  const spy = vi.spyOn(repo, 'listCampaignsBySchool').mockResolvedValue({ ...page, items: [jan] });
  const seenCampaignIds = [jan.campaignId];
  expect((await post({ ...start, seenCampaignIds })).status).toBe(200);
  expect(
    (
      await post(
        { ...finish, expectedVersion: 1, seenCampaignIds, outcome: 'REFERRED' },
        'reviewed-jan',
      )
    ).status,
  ).toBe(200);
  expect((await send(base)).body.summary.openStudents).toBe(2);
  spy.mockRestore();
  const result = (await send(detail)).body;
  expect(result.review).toMatchObject({
    status: 'NEW',
    version: 2,
    newCount: 1,
    // The previous review's deadline is cleared. The new miss is due when it closes.
    dueDate: '2026-12-10',
    overdue: true,
    mine: false,
    outcome: null,
  });
  expect(result.activity).toHaveLength(2);
  expect((await send(base)).body.summary.openStudents).toBe(3);
  expect((await post({ ...start, expectedVersion: 2, seenCampaignIds })).status).toBe(409);
  expect((await post({ ...start, expectedVersion: 2 })).status).toBe(200);
  expect(await repo.listReviewEvents(school, student)).toHaveLength(3);
});
