import { z } from 'zod';
import { DomainError, type StaffAssignment } from '@poshanpass/domain';
import type { PoshanPassRepository } from '../repos/types.js';
import { sealContact, smsBody, type SmsConfig } from '../sms/receipts.js';

export const ContactAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), studentId: z.string().min(1),
    phone: z.string().trim().regex(/^(?:\+91)?[6-9]\d{9}$/),
    language: z.enum(['en', 'hi']), optedIn: z.literal(true) }).strict(),
  z.object({ action: z.literal('remove'), studentId: z.string().min(1) }).strict(),
]);

export async function receiptSms(repo: PoshanPassRepository, staff: StaffAssignment,
  config: SmsConfig | undefined, now: string, input?: z.infer<typeof ContactAction>) {
  const { schoolId } = staff;
  const school = await repo.getSchool(schoolId);
  if (!staff.active || staff.role !== 'COORDINATOR' || !school || school.districtId !== staff.districtId)
    throw new DomainError('FORBIDDEN', 'Only the school coordinator can manage receipt SMS.');
  if (!config && !input) return { mode: 'off', students: [], messages: [] };
  const roster = await repo.listRoster(schoolId);
  if (input) {
    if (!roster.some(r => r.studentId === input.studentId && (r.active || input.action === 'remove')))
      throw new DomainError('NOT_FOUND', 'Student not found in this school.');
    if (input.action === 'save') {
      if (!config) throw new DomainError('INVALID_STATE_TRANSITION', 'SMS is disabled.');
      const contact = await sealContact(config, schoolId, input.studentId, input.language,
        '+91' + input.phone.slice(-10), now, staff.cognitoSub);
      await repo.sms.setContact(schoolId, input.studentId, contact);
    } else {
      await repo.sms.setContact(schoolId, input.studentId, null);
    }
    return { ok: true };
  }
  const [contacts, jobs] = await Promise.all([repo.sms.contacts(schoolId), repo.sms.recent(schoolId)]);
  const byId = new Map(contacts.map(contact => [contact.studentId, contact]));
  return {
    mode: config?.mode ?? 'off',
    students: roster.filter(r => r.active).map(({ studentId, studentRef }) => {
      const contact = byId.get(studentId);
      return { studentId, studentRef, masked: contact?.masked, language: contact?.language };
    }),
    messages: jobs.map(job => ({
      id: job.id, source: job.source, studentRef: job.studentRef, receiptId: job.receiptId,
      collectedAt: job.collectedAt, status: job.status, masked: job.masked, reason: job.reason,
      attempts: job.attempts, language: job.language,
      ...(job.language ? { body: smsBody(job, job.language) } : {}),
    })),
  };
}
