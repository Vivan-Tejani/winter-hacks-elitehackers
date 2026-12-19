import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { it, expect, vi } from 'vitest';
import { reminderKind } from '@poshanpass/domain';
import {
  createLocalDevServer,
  createFamilyHttpHandler,
  createStaffHttpHandler,
  MemoryTokenSecret,
  DynamoPoshanPassRepository,
} from '../src/index.js';
import { runReminders, getInbox } from '../src/reports/reminders.js';

const schoolId = 'school-demo-01',
  studentId = 'stu-002';
const now = Date.parse('2026-12-18T02:30:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const coord = 'demo-sub-coordinator-01',
  operator = 'demo-sub-operator-01',
  approver = 'demo-sub-approver-01';

async function setup() {
  const { repo } = await createLocalDevServer();
  let time = now;
  const tokenSecret = new MemoryTokenSecret();
  const handler = createStaffHttpHandler({
    repo,
    tokenSecret,
    sms: { mode: 'simulate', key: tokenSecret },
    localAuthMode: true,
    now: () => iso(time),
  });
  const family = createFamilyHttpHandler({ repo, tokenSecret, nowMs: () => time });
  const send = async (
    sub: string,
    body?: unknown,
    path = '/v1/recoveries',
    key = 'pickup-test-key',
  ) => {
    const event = {
      rawPath: path,
      rawQueryString: '',
      headers: { authorization: 'Bearer dev:' + sub, 'idempotency-key': key },
      body: JSON.stringify(body),
      requestContext: { requestId: 'demo', http: { method: body ? 'POST' : 'GET', path } },
    } as unknown as APIGatewayProxyEventV2;
    const response = await (path.startsWith('/v1/family/') ? family : handler)(event);
    expect(response.headers?.['cache-control']).toBe('no-store');
    return { status: response.statusCode, ...JSON.parse(response.body!) };
  };
  const base = '/v1/schools/' + schoolId + '/follow-ups/' + studentId;
  const campaignId = (await send(coord, undefined, base)).student.history[0].campaignId as string;
  const review = (action: string, expectedVersion: number, extra = {}) =>
    send(
      coord,
      { action, expectedVersion, seenCampaignIds: [campaignId], ...extra },
      base + '/actions',
    );
  const fileId = 'file-demo';
  await repo.createFile({
    fileId,
    schoolId,
    purpose: 'RECOVERY_ORDER',
    s3Key: 'test',
    s3VersionId: 'pinned',
    contentType: 'application/pdf',
    status: 'READY',
    uploadedBySub: coord,
    createdAt: iso(now),
  });
  const request = {
    action: 'REQUEST',
    expectedVersion: 0,
    studentId,
    campaignId,
    fileId,
    reference: 'DEMO-R-01',
    pickupWindow: { startsAt: iso(now), endsAt: iso(now + 3600000), timezone: 'Asia/Kolkata' },
  };
  const complete = async () => {
    expect((await review('START', 0)).status).toBe(200);
    expect((await review('COMPLETE', 1, { outcome: 'REFERRED' })).status).toBe(200);
  };
  const issue = async () => {
    await complete();
    const { item } = await send(coord, request);
    const id = item.id;
    expect(
      (await send(approver, { id, action: 'APPROVE', expectedVersion: 1, verified: true })).status,
    ).toBe(200);
    const { token } = await send(coord, { id, action: 'PASS', expectedVersion: 2 });
    const pass = await send('', { token }, '/v1/family/pass');
    expect(pass).toMatchObject({ status: 'OPEN', grainGrams: 500 });
    return {
      id,
      token,
      redeem: { id, action: 'REDEEM', code: pass.pickupCode, expectedVersion: 2 },
    };
  };
  return {
    repo,
    send,
    complete,
    issue,
    review,
    request,
    clock: (value: number) => {
      time = value;
    },
  };
}

it('restricts receipt SMS contacts to coordinators and never returns the phone or ciphertext', async () => {
  const { send, repo } = await setup();
  const path = '/v1/receipt-sms';
  const input = { action: 'save', studentId, phone: '9000000123', language: 'en', optedIn: true };
  for (const role of [operator, approver]) {
    expect((await send(role, undefined, path)).status).toBe(403);
    expect((await send(role, input, path)).status).toBe(403);
  }
  expect((await send(coord, { ...input, studentId: 'wrong' }, path)).status).toBe(404);
  expect((await send(coord, { ...input, phone: '123' }, path)).status).toBe(400);
  expect((await send(coord, { ...input, optedIn: false }, path)).status).toBe(400);
  expect((await send(coord, input, path)).status).toBe(200);
  const result = await send(coord, undefined, path);
  expect(result.messages).toEqual([]);
  expect(result.students).toContainEqual({ studentId, studentRef: 'BV-02', language: 'en', masked: '+91 ••••••0123' });
  expect(JSON.stringify(result)).not.toMatch(/9000000123|sealed|updatedBy/);
  expect(JSON.stringify(await repo.sms.contact(schoolId, studentId))).not.toContain(input.phone);
  expect((await send(coord, { action: 'remove', studentId }, path)).status).toBe(200);
  expect(await repo.sms.contact(schoolId, studentId)).toBeUndefined();
});

it('classifies new, due, overdue, escalated and urgent work at exact boundaries', () => {
  expect(reminderKind(0, true, 3, 7)).toBe('NEW');
  expect([-1, 0, 1, 2, 3, 6, 7].map((n) => reminderKind(n, false, 3, 7))).toEqual([
    null,
    'DUE',
    'OVERDUE',
    'OVERDUE',
    'ESCALATED',
    'ESCALATED',
    'URGENT',
  ]);
  expect(reminderKind(3, false, 4, 8)).toBe('OVERDUE');
});
it('deduplicates scheduled work and suppresses queued or future reminders after a review changes', async () => {
  const { repo, review } = await setup();
  const staff = (await repo.getStaffAssignment(coord))!;
  expect((await runReminders(repo, [schoolId, schoolId], now)).created).toBe(3);
  expect((await runReminders(repo, [schoolId], now + 30000)).created).toBe(0);
  const stale = (await getInbox(repo, staff, now)).alerts.find((a) => a.studentId === studentId)!;
  await review('START', 0);
  expect(await repo.recordAlert(schoolId, { ...stale, id: 'late-task' })).toBe(false);
  await review('ATTEMPT', 1, { reason: 'UNKNOWN', dueDate: '2026-12-19' });
  const target = async (ms: number) =>
    (await getInbox(repo, staff, ms)).alerts.find((a) => a.studentId === studentId);
  expect(await target(Date.parse('2026-12-18T18:29:59Z'))).toBeUndefined();
  expect((await target(Date.parse('2026-12-18T18:30:00Z')))?.kind).toBe('DUE');
  expect((await target(Date.parse('2026-12-22T05:00:00Z')))?.kind).toBe('ESCALATED');
  await review('COMPLETE', 2, { outcome: 'UNREACHABLE' });
  expect(await target(now + 10 * 86400000)).toBeUndefined();
  expect(await repo.listAlerts(schoolId)).toHaveLength(3);
});
it('restricts monitoring to authorised schools, never disclosing student data to approvers', async () => {
  const { repo, send } = await setup();
  const staff = (await repo.getStaffAssignment(approver))!;
  const school = (await repo.getSchool(schoolId))!;
  await repo.upsertSchool({ ...school, schoolId: 'second' });
  await repo.upsertSchool({ ...school, schoolId: 'foreign', districtId: 'outside' });
  const district = await getInbox(repo, { ...staff, monitorSchoolIds: ['second', schoolId] }, now);
  expect(district.schools).toHaveLength(2);
  expect(district.schools[0]).toMatchObject({ overdue: 3, urgent: 3, escalated: 3 });
  expect(JSON.stringify(district)).not.toMatch(/stu-|BV-|studentId/);
  await expect(
    getInbox(repo, { ...staff, monitorSchoolIds: ['foreign'] }, now),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect((await send(operator, undefined, '/v1/notifications')).status).toBe(403);
});
it('requires a reviewed original miss, valid order, frozen quantity and independent approval', async () => {
  const { repo, send, complete, request } = await setup();
  expect((await send(coord, request)).status).toBe(400);
  await complete();
  for (const change of [{ grainGrams: 10000 }, { fileId: 'missing' }, { studentId: 'stu-005' }]) {
    expect((await send(coord, { ...request, ...change })).status).toBe(400);
  }
  const { item } = await send(coord, request);
  expect(item.grainGrams).toBe(500);
  expect((await send(coord, request)).status).toBe(409);
  const decision = { action: 'APPROVE', id: item.id, expectedVersion: 1, verified: true };
  expect((await send(coord, decision)).status).toBe(403);
  expect((await send(approver, { ...decision, verified: false })).status).toBe(400);
  expect((await send(operator)).items).toEqual([]);
  expect(JSON.stringify((await send(approver)).items)).not.toMatch(/studentId|BV-02|codeDigest/);
  const profile = (await repo.getStaffAssignment(coord))!;
  await repo.upsertStaffAssignment({ ...profile, role: 'APPROVER' });
  expect((await send(coord, decision)).status).toBe(403);
  await repo.upsertStaffAssignment(profile);
  expect(
    (
      await send(approver, {
        id: item.id,
        action: 'DECLINE',
        expectedVersion: 1,
        reason: 'Order mismatch',
      })
    ).status,
  ).toBe(200);
  expect((await send(coord, { ...request, expectedVersion: 2 })).status).toBe(200);
  expect((await send(approver, decision)).status).toBe(409);
});
it('reserves recovery stock once and releases an expired pickup without changing the original campaign', async () => {
  const { repo, send, issue, clock } = await setup();
  const siteId = 'site-hall-01';
  const before = await repo.getStock(schoolId, siteId);
  const { id } = await issue();
  expect(await repo.getStock(schoolId, siteId)).toEqual({
    ...before, availableGrams: before.availableGrams - 500, reservedGrams: before.reservedGrams + 500,
  });
  clock(now + 3600000);
  const release = { action: 'RELEASE', id, expectedVersion: 2 };
  expect((await send(coord, release)).status).toBe(403);
  expect((await send(approver, release)).status).toBe(200);
  expect((await send(approver, release)).status).toBe(409);
  expect(await repo.getStock(schoolId, siteId)).toEqual(before);
});

it('enforces site, time, role, code and link expiry and invalidates old passes on reapproval', async () => {
  const { repo, send, issue, clock, request } = await setup();
  const { redeem, token, id } = await issue();
  const profile = (await repo.getStaffAssignment(operator))!;
  await repo.upsertStaffAssignment({ ...profile, pickupSiteId: 'other' });
  expect((await send(operator, redeem)).status).toBe(403);
  await repo.upsertStaffAssignment(profile);
  expect((await send(approver, { id, action: 'PASS', expectedVersion: 2 })).status).toBe(403);
  expect(
    (
      await send(operator, {
        ...redeem,
        code: redeem.code === '0000000000' ? '1111111111' : '0000000000',
      })
    ).status,
  ).toBe(404);
  clock(now - 1);
  expect((await send(operator, redeem)).code).toBe('PICKUP_WINDOW_CLOSED');
  clock(now + 3600000);
  expect((await send(operator, redeem)).code).toBe('PICKUP_WINDOW_CLOSED');
  expect((await send('', { token }, '/v1/family/pass')).status).toBe('ENDED');
  const retry = {
    ...request,
    expectedVersion: 2,
    pickupWindow: {
      ...request.pickupWindow,
      startsAt: iso(now + 3600000),
      endsAt: iso(now + 7200000),
    },
  };
  expect((await send(coord, retry)).status).toBe(200);
  expect(
    (await send(approver, { id, action: 'APPROVE', verified: true, expectedVersion: 3 })).status,
  ).toBe(200);
  expect((await send('', { token }, '/v1/family/pass')).code).toBe('PASS_UNAVAILABLE');
});
it('records one receipt under competing redemptions, safely retries and preserves the closed source', async () => {
  const { repo, send, issue, request } = await setup();
  const original = async () => [
    await repo.getCampaign(request.campaignId),
    await repo.listCampaignPasses(request.campaignId),
    await repo.listAuditEvents(request.campaignId),
  ];
  const before = structuredClone(await original());
  const { redeem, token } = await issue();
  expect(await repo.sms.recent(schoolId)).toEqual([]);
  const race = await Promise.all(
    ['key-test-01', 'key-test-02'].map((key) => send(operator, redeem, undefined, key)),
  );
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  const success = race.find((r) => r.status === 200)!;
  const again = await send(
    operator,
    redeem,
    undefined,
    race[0] === success ? 'key-test-01' : 'key-test-02',
  );
  expect(again.item.receipt).toEqual(success.item.receipt);
  expect(await repo.sms.recent(schoolId)).toEqual([
    expect.objectContaining({ source: 'recovery', receiptId: success.item.receipt.receiptId }),
  ]);
  expect((await send(coord, { ...request, expectedVersion: 3 })).status).toBe(409);
  const pass = await send('', { token }, '/v1/family/pass');
  expect(pass.status).toBe('COLLECTED');
  expect(pass.pickupCode).toBeUndefined();
  expect(pass.receipt.collectedBySub).toBeUndefined();
  expect(await original()).toEqual(before);
});
it('uses atomic DynamoDB conditions for notice deduplication and recovery audit writes', async () => {
  const { repo, issue } = await setup();
  await issue();
  await runReminders(repo, [schoolId], now);
  const table = new DynamoPoshanPassRepository(
    'test',
    new DynamoDBClient({ region: 'ap-south-1' }),
  );
  const send = vi.fn().mockResolvedValue({});
  (table as unknown as { doc: unknown }).doc = { send };
  await table.recordAlert(schoolId, (await repo.listAlerts(schoolId))[0]!);
  await table.saveRecovery((await repo.listRecoveries(schoolId))[0]!);
  const [alert, recovery] = send.mock.calls.map(([cmd]) => cmd.input.TransactItems);
  expect(alert[0].ConditionCheck.ConditionExpression).toBe('attribute_not_exists(PK)');
  expect(alert[1].Put.ConditionExpression).toBe('attribute_not_exists(PK)');
  expect(recovery[0].Put.ExpressionAttributeValues).toEqual({ ':v': 1, ':done': 'COLLECTED' });
  expect(recovery[1].Put.ConditionExpression).toBe('attribute_not_exists(PK)');
});
