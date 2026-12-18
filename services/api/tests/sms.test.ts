import { describe, expect, it, vi } from 'vitest';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { PinpointSMSVoiceV2Client } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { DynamoPoshanPassRepository, MemoryPoshanPassRepository, MemoryTokenSecret, seedFixturesIntoRepository } from '../src/index.js';
import { newJob, runSms, sealContact, smsBody, type Sender, type SmsConfig } from '../src/sms/receipts.js';
import { MemorySmsStore } from '../src/sms/store.js';
import { awsSender, recordDelivery } from '../src/sms/aws.js';

const school = 'school-demo-01';
const live: SmsConfig = { mode: 'live', key: new MemoryTokenSecret('test-only') };
const now = Date.parse('2026-12-19T19:20:00.000Z');
const at = new Date(now).toISOString();
const student = { studentId: 'stu-001', studentRef: 'BV-01' };
const site = { siteId: 'hall', label: 'Main hall', labelHi: 'मुख्य हॉल', instructions: 'test' };
const receipt = { collectedAt: at, grainGrams: 500, receiptId: 'rcpt-123', collectedBySub: 'operator' };
const phone = '+919000000123';

async function setup(config = live) {
  const store = new MemorySmsStore();
  const job = newJob(config.mode, 'campaign', school, student, site, receipt);
  store.enqueue(job);
  const contact = await sealContact(config, school, student.studentId, 'hi', phone,
    new Date(now - 1000).toISOString(), 'coordinator');
  await store.setContact(school, student.studentId, contact);
  const read = () => store.get(school, job.id);
  const send = vi.fn<Sender>().mockResolvedValue({ status: 'accepted', providerId: 'aws-1' });
  const run = (delta = 0) => runSms(store, config, now + delta, send);
  const report = (messageStatus: string, messageId = 'aws-1', isFinal = true) =>
    recordDelivery(store, { context: { school, job: job.id }, eventType: 'TEXT_' + messageStatus,
      messageStatus, messageId, isFinal });
  return { store, job, contact, read, send, run, report };
}

describe('one-way pickup SMS', () => {
  it('formats both languages in IST across midnight with no student, operator or credential', async () => {
    const { job, contact } = await setup();
    expect(smsBody(job, 'en')).toBe('PoshanPass: Collection of 500 g recorded on 20/12/2026 at 00:50 IST at Main hall. Receipt: rcpt-123');
    expect(smsBody(job, 'hi')).toContain('500 ग्राम अनाज का वितरण 20/12/2026 को 00:50 बजे मुख्य हॉल');
    expect(JSON.stringify({ contact, job })).not.toContain(phone);
  });

  it('blocks a contact copied to another student and bounds decryption retries', async () => {
    const { store, contact, run, read, send } = await setup();
    const other = await sealContact(live, school, 'another', 'en', phone, at, 'coordinator');
    await store.setContact(school, student.studentId, { ...contact, sealed: other.sealed });
    await run();
    expect((await read())?.status).toBe('retry');
    await run(60_000);
    await run(120_000);
    expect(await read()).toMatchObject({ status: 'failed', reason: 'unreadable' });
    expect(send).not.toHaveBeenCalled();
  });

  it('never calls an AWS sender during simulation', async () => {
    const { run, send, read } = await setup({ ...live, mode: 'simulate' });
    await run();
    expect(send).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ status: 'simulated', language: 'hi', masked: '+91 ••••••0123' });
  });

  it('leases once under concurrent workers and handles duplicate, unrelated and late reports', async () => {
    const { run, send, read, report } = await setup();
    await Promise.all([run(), run(), run()]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.anything(), phone, 'hi', expect.stringContaining('rcpt-123'));
    await report('DELIVERED', 'wrong-id');
    await report('PENDING', 'aws-1', false);
    expect((await read())?.status).toBe('accepted');
    await report('DELIVERED');
    const delivered = await read();
    expect(delivered?.status).toBe('delivered');
    await report('DELIVERED');
    await report('FAILED');
    expect(await read()).toEqual(delivered);
  });

  it('preserves a final carrier report arriving before SendTextMessage returns', async () => {
    const { send, report, run, read } = await setup();
    send.mockImplementationOnce(async () => {
      await report('SUCCESSFUL');
      return { status: 'accepted', providerId: 'aws-1' };
    });
    await run();
    expect((await read())?.status).toBe('carrier');
  });

  it('retries a throttle twice with backoff, then stops', async () => {
    const { run, send, read } = await setup();
    send.mockResolvedValue({ status: 'throttled' });
    await run();
    await run(59999);
    expect(send).toHaveBeenCalledTimes(1);
    await run(60000);
    await run(359999);
    expect(send).toHaveBeenCalledTimes(2);
    await run(360000);
    await run(480000);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await read()).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('does not resend on network uncertainty and reconciles a late delivery failure', async () => {
    const { run, send, read, report } = await setup();
    send.mockRejectedValue(new Error('timeout'));
    await run();
    await run(500000);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await read())?.status).toBe('unknown');
    await report('UNREACHABLE');
    expect(await read()).toMatchObject({ status: 'failed', reason: 'delivery' });
  });

  it('never redirects an earlier receipt to a new number or a removed contact', async () => {
    for (const remove of [true, false]) {
      const { store, run, send, read, contact } = await setup();
      await store.setContact(school, student.studentId, remove ? null : {
        ...contact, updatedAt: new Date(now + 1).toISOString(),
      });
      await run(100);
      expect(send).not.toHaveBeenCalled();
      expect((await read())?.status).toBe('skipped');
    }
  });

  it('expires unsent work and never retries a crashed in-flight send', async () => {
    const { run, send, read, store, job } = await setup();
    await run(86400000);
    expect(await read()).toMatchObject({ status: 'skipped', reason: 'expired' });
    store.enqueue({ ...job, status: 'sending' });
    await run();
    expect((await read())?.status).toBe('unknown');
    expect(send).not.toHaveBeenCalled();
  });

  it('submits registered templates to the AWS SDK and handles service errors without network calls', async () => {
    const { job } = await setup();
    const client = new PinpointSMSVoiceV2Client({ region: 'ap-south-1' });
    const mock = vi.fn().mockResolvedValueOnce({ MessageId: 'id' })
      .mockRejectedValueOnce({ name: 'ThrottlingException' })
      .mockRejectedValueOnce({ $metadata: { httpStatusCode: 400 } });
    client.send = mock;
    const sender = awsSender({ SMS_SENDER: 'TESTID', SMS_ENTITY: '1234', SMS_TEMPLATE_HI: 'hi-id',
      SMS_TEMPLATE_EN: 'en-id', SMS_CONFIGURATION_SET: 'set' }, client);
    expect(await sender(job, phone, 'en', 'Test')).toEqual({ status: 'accepted', providerId: 'id' });
    expect(mock.mock.calls[0]![0].input).toMatchObject({
      MessageType: 'TRANSACTIONAL', DestinationPhoneNumber: phone,
      DestinationCountryParameters: { IN_TEMPLATE_ID: 'en-id', IN_ENTITY_ID: '1234' },
      Context: { school, job: job.id },
    });
    expect(await sender(job, phone, 'hi', 'Test')).toEqual({ status: 'throttled' });
    expect(mock.mock.calls[1]![0].input.DestinationCountryParameters.IN_TEMPLATE_ID).toBe('hi-id');
    expect(await sender(job, phone, 'en', 'Test')).toEqual({ status: 'rejected' });
    client.destroy();
  });

  it('includes the outbox in the same DynamoDB transaction as collection and stock', async () => {
    const { job } = await setup();
    const repo = new DynamoPoshanPassRepository('test', new DynamoDBClient({ region: 'ap-south-1' }));
    const send = vi.fn().mockResolvedValue({});
    (repo as unknown as { doc: unknown }).doc = { send };
    const stock = { kind: 'collect' as const, schoolId: school, siteId: 'hall', grams: 500 };
    await repo.redeemPassTransaction({
      campaignId: 'campaign', codeDigest: 'private', operatorSub: 'operator', idempotencyKey: 'key',
      receipt, stock, nowUtc: at, sms: job,
      audit: { campaignId: 'campaign', auditId: 'audit', action: 'pickup:redeem', actorSub: 'operator', version: 1, timestamp: at },
    });
    const tx = send.mock.calls[0]![0].input.TransactItems;
    expect(tx).toHaveLength(6);
    expect(tx[4].Update.Key.SK).toBe('STOCK#hall');
    expect(tx[5].Put.Item).toMatchObject({ GSI1PK: 'SMS_DUE', data: job });
    expect(tx[5].Put.ConditionExpression).toBe('attribute_not_exists(PK)');
  });

  it('does not populate the synthetic roster with personal data', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    expect(await repo.sms.contacts(school)).toEqual([]);
    expect(await repo.sms.recent(school)).toEqual([]);
  });
});
