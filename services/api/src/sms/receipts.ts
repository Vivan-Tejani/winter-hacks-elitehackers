import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PassReceipt, PickupSite } from '@poshanpass/domain';
import type { TokenSecretPort } from '../adapters/ports.js';

export type Language = 'en' | 'hi';
export interface SmsConfig {
  mode: 'simulate' | 'live';
  key: TokenSecretPort;
}

export interface Contact {
  studentId: string;
  language: Language;
  updatedAt: string;
  updatedBy: string;
  masked: string;
  sealed: string;
}

export interface ReceiptJob {
  id: string;
  schoolId: string;
  studentId: string;
  studentRef: string;
  source: 'campaign' | 'recovery';
  mode: SmsConfig['mode'];
  site: { en: string; hi: string };
  receiptId: string;
  collectedAt: string;
  grams: number;
  status: 'queued' | 'sending' | 'retry' | 'simulated' | 'skipped' | 'failed' | 'unknown'
    | 'accepted' | 'carrier' | 'delivered';
  version: number;
  attempts: number;
  due?: number | undefined;
  language?: Language;
  masked?: string;
  providerId?: string;
  reason?: 'no-contact' | 'changed' | 'expired' | 'unreadable' | 'rejected' | 'uncertain' | 'delivery';
}

export interface SmsStore {
  contact(schoolId: string, studentId: string): Promise<Contact | undefined>;
  contacts(schoolId: string): Promise<Contact[]>;
  setContact(schoolId: string, studentId: string, value: Contact | null): Promise<void>;
  recent(schoolId: string): Promise<ReceiptJob[]>;
  due(now: number): Promise<ReceiptJob[]>;
  get(schoolId: string, id: string): Promise<ReceiptJob | undefined>;
  replace(job: ReceiptJob, previousVersion: number): Promise<boolean>;
}

export function newJob(mode: SmsConfig['mode'], source: ReceiptJob['source'], schoolId: string,
  student: { studentId: string; studentRef: string }, site: PickupSite, receipt: PassReceipt): ReceiptJob {
  return {
    id: receipt.collectedAt + '#' + randomUUID(), schoolId, source, mode,
    studentId: student.studentId, studentRef: student.studentRef,
    site: { en: site.label, hi: site.labelHi ?? site.label },
    receiptId: receipt.receiptId, collectedAt: receipt.collectedAt, grams: receipt.grainGrams,
    version: 1, attempts: 0, status: 'queued', due: Date.parse(receipt.collectedAt),
  };
}

export function smsBody(job: ReceiptJob, language: Language): string {
  const d = new Date(Date.parse(job.collectedAt) + 330 * 60_000).toISOString();
  const date = d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  const time = d.slice(11, 16);
  const site = job.site[language].replace(/\s+/g, ' ').trim();
  return language === 'hi'
    ? 'पोषण पास: ' + job.grams + ' ग्राम अनाज का वितरण ' + date + ' को ' + time +
      ' बजे ' + site + ' में दर्ज हुआ। रसीद: ' + job.receiptId
    : 'PoshanPass: Collection of ' + job.grams + ' g recorded on ' + date + ' at ' + time +
      ' IST at ' + site + '. Receipt: ' + job.receiptId;
}

// Separate contact encryption key. Bind each ciphertext to its own school and student.
async function key(config: SmsConfig) {
  return createHash('sha256').update(await config.key.getSigningSecret()).digest();
}

export async function sealContact(config: SmsConfig, schoolId: string, studentId: string,
  language: Language, phone: string, updatedAt: string, updatedBy: string): Promise<Contact> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await key(config), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([schoolId, studentId])));
  const data = Buffer.concat([cipher.update(phone, 'utf8'), cipher.final()]);
  return { studentId, language, updatedAt, updatedBy,
    masked: phone === 'demo' ? 'Demo guardian' : '+91 ••••••' + phone.slice(-4),
    sealed: Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64') };
}

async function unseal(config: SmsConfig, schoolId: string, contact: Contact) {
  const bytes = Buffer.from(contact.sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', await key(config), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(JSON.stringify([schoolId, contact.studentId])));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

export type SendResult = { status: 'accepted'; providerId: string } |
  { status: 'rejected' | 'throttled' | 'unknown' };

export type Sender = (job: ReceiptJob, phone: string, language: Language, body: string) => Promise<SendResult>;

async function dispatch(store: SmsStore, config: SmsConfig, job: ReceiptJob, now: number, send?: Sender) {
  if (job.mode !== config.mode || job.due === undefined || job.due > now) return;
  const update = (patch: Partial<ReceiptJob>) =>
    store.replace({ ...job, due: undefined, ...patch, version: job.version + 1 }, job.version);

  // A worker could have died after the provider accepted a text. Never send it blindly again.
  if (job.status === 'sending' || job.status === 'accepted') return update({ status: 'unknown', reason: 'uncertain' });
  if (job.status !== 'queued' && job.status !== 'retry') return;
  if (now - Date.parse(job.collectedAt) >= 86_400_000)
    return update({ status: 'skipped', reason: 'expired' });
  const contact = await store.contact(job.schoolId, job.studentId);
  if (!contact) return update({ status: 'skipped', reason: 'no-contact' });
  if (contact.studentId !== job.studentId)
    return update({ status: 'failed', reason: 'unreadable' });
  if (Date.parse(contact.updatedAt) > Date.parse(job.collectedAt))
    return update({ status: 'skipped', reason: 'changed' });

  const { language, masked } = contact;
  let phone: string;
  try {
    phone = await unseal(config, job.schoolId, contact);
  } catch {
    // Do not let a corrupt record or unavailable key monopolise the due index.
    if (job.attempts < 2)
      return update({ status: 'retry', due: now + 60_000, attempts: job.attempts + 1 });
    return update({ status: 'failed', reason: 'unreadable' });
  }
  if (config.mode === 'simulate')
    return update({ status: 'simulated', masked, language, attempts: 1 });
  if (!send || !/^\+91[6-9]\d{9}$/.test(phone))
    return update({ status: 'failed', reason: 'rejected' });

  // Conditional lease makes overlapping runs and eventually consistent index reads safe.
  const claimed: ReceiptJob = { ...job, version: job.version + 1, status: 'sending',
    due: now + 120_000, language, masked, attempts: job.attempts + 1 };
  if (!await store.replace(claimed, job.version)) return;
  const finish = (patch: Partial<ReceiptJob>) =>
    store.replace({ ...claimed, due: undefined, ...patch, version: claimed.version + 1 }, claimed.version);
  const latest = await store.contact(job.schoolId, job.studentId);
  if (latest?.sealed !== contact.sealed) return finish({ status: 'skipped', reason: 'changed' });
  const result = await send(claimed, phone, language, smsBody(job, language))
    .catch(() => ({ status: 'unknown' as const }));
  if (result.status === 'accepted')
    return finish({ status: 'accepted', providerId: result.providerId, due: now + 73 * 3600_000 });
  if (result.status === 'throttled' && claimed.attempts < 3)
    return finish({ status: 'retry', due: now + (claimed.attempts === 1 ? 60_000 : 300_000) });
  if (result.status === 'unknown') return finish({ status: 'unknown', reason: 'uncertain' });
  return finish({ status: 'failed', reason: 'rejected' });
}

export async function runSms(store: SmsStore, config: SmsConfig, now: number, send?: Sender) {
  const jobs = await store.due(now);
  const results = await Promise.allSettled(jobs.map(job => dispatch(store, config, job, now, send)));
  if (results.some(result => result.status === 'rejected')) throw new Error('SMS queue processing failed.');
}
