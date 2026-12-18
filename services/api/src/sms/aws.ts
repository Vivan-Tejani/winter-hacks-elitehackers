import { PinpointSMSVoiceV2Client, SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { z } from 'zod';
import type { Sender, SmsStore } from './receipts.js';

export function awsSender(
  env: NodeJS.ProcessEnv,
  // SendTextMessage has no client idempotency token. Retry only explicit throttling.
  client = new PinpointSMSVoiceV2Client({ maxAttempts: 1 }),
): Sender {
  const sender = env['SMS_SENDER'];
  const entity = env['SMS_ENTITY'];
  const hi = env['SMS_TEMPLATE_HI'];
  const en = env['SMS_TEMPLATE_EN'];
  const set = env['SMS_CONFIGURATION_SET'];
  if (!sender || !entity || !hi || !en || !set) throw new Error('Receipt SMS settings incomplete.');
  return async (job, phone, language, body) => {
    try {
      const response = await client.send(new SendTextMessageCommand({
        OriginationIdentity: sender,
        DestinationPhoneNumber: phone,
        MessageBody: body,
        MessageType: 'TRANSACTIONAL',
        ConfigurationSetName: set,
        DestinationCountryParameters: { IN_ENTITY_ID: entity, IN_TEMPLATE_ID: language === 'hi' ? hi : en },
        Context: { school: job.schoolId, job: job.id },
        TimeToLive: 3600,
      }), { abortSignal: AbortSignal.timeout(8000) });
      return response.MessageId
        ? { status: 'accepted', providerId: response.MessageId }
        : { status: 'unknown' };
    } catch (e) {
      const error = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      const code = error.$metadata?.httpStatusCode;
      if (code === 429 || error.name === 'ThrottlingException') return { status: 'throttled' };
      if (code && code >= 400 && code < 500 && code !== 408) return { status: 'rejected' };
      // Provider errors may include the phone number. Never log them.
      return { status: 'unknown' };
    }
  };
}

const Delivery = z.object({
  context: z.object({ school: z.string().min(1), job: z.string().min(1) }),
  messageId: z.string().min(1),
  eventType: z.string().startsWith('TEXT_'),
  messageStatus: z.string(),
  isFinal: z.literal(true),
});

export async function recordDelivery(store: SmsStore, payload: unknown) {
  const event = Delivery.safeParse(payload);
  if (!event.success) return;
  const { context, messageId, messageStatus } = event.data;
  // A delivery report can arrive before the SendTextMessage response.
  for (let attempt = 0; attempt < 3; attempt++) {
    const job = await store.get(context.school, context.job);
    if (!job || job.mode !== 'live' || (job.providerId && job.providerId !== messageId)) return;
    if (!['sending', 'accepted', 'unknown'].includes(job.status)) return;
    const status = messageStatus === 'DELIVERED' ? 'delivered'
      : messageStatus === 'SUCCESSFUL' ? 'carrier'
      : messageStatus === 'UNKNOWN' ? 'unknown' : 'failed';
    if (job.providerId && status === job.status) return;
    const { reason: _old, ...base } = job;
    if (await store.replace({
      ...base, status, providerId: messageId, version: job.version + 1, due: undefined,
      ...(status === 'failed' ? { reason: 'delivery' } : {}),
    }, job.version)) return;
  }
  throw new Error('Concurrent SMS status update.');
}
