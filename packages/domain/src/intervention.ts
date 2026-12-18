import { z } from 'zod';
import { IsoCalendarDateSchema, UtcTimestampSchema } from './dates.js';
import { PassReceiptSchema, PickupWindowSchema, PickupSiteSchema } from './schemas.js';
import { StudentBandSchema } from './policy.js';

const id = z.string().min(1);
const version = z.number().int().nonnegative().safe();
const AlertKind = z.enum(['NEW', 'DUE', 'OVERDUE', 'ESCALATED', 'URGENT']);
export const AlertSchema = z.object({
  id,
  studentId: id,
  studentRef: id,
  repeat: z.boolean(),
  kind: AlertKind,
  day: IsoCalendarDateSchema,
  dueDate: IsoCalendarDateSchema,
  daysLate: version,
  at: UtcTimestampSchema,
  reviewVersion: version,
});
export type Alert = z.infer<typeof AlertSchema>;
export interface SchoolAlerts {
  schoolId: string;
  name: string;
  open: number;
  overdue: number;
  escalated: number;
  urgent: number;
}
export interface Inbox {
  schools: SchoolAlerts[];
  alerts: Alert[];
  history: Alert[];
  escalationDays: number;
  urgentDays: number;
}
export function reminderKind(
  daysLate: number,
  isNew: boolean,
  escalationDays: number,
  urgentDays: number,
): Alert['kind'] | null {
  if (daysLate >= urgentDays) return 'URGENT';
  if (daysLate >= escalationDays) return 'ESCALATED';
  if (daysLate > 0) return 'OVERDUE';
  if (isNew) return 'NEW';
  return daysLate === 0 ? 'DUE' : null;
}

const reference = z.string().trim().min(3).max(100);
const existing = z.object({ id, expectedVersion: version });
const code = z.string().regex(/^\d{10}$/);
export const RecoveryActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('REQUEST'),
      studentId: id,
      campaignId: id,
      fileId: id,
      reference,
      pickupWindow: PickupWindowSchema,
      expectedVersion: version,
    })
    .strict(),
  existing.extend({ action: z.literal('APPROVE'), verified: z.literal(true) }).strict(),
  existing.extend({ action: z.literal('DECLINE'), reason: reference }).strict(),
  existing.extend({ action: z.literal('PASS') }).strict(),
  existing.extend({ action: z.literal('RELEASE') }).strict(),
  existing.extend({ action: z.literal('CHECK'), code }).strict(),
  existing.extend({ action: z.literal('REDEEM'), code }).strict(),
]);
export type RecoveryAction = z.infer<typeof RecoveryActionSchema>;
export const RecoverySchema = z.object({
  id,
  schoolId: id,
  districtId: id,
  campaignId: id,
  studentId: id,
  studentRef: id,
  band: StudentBandSchema,
  grainGrams: z.number().int().positive(),
  dates: z.array(IsoCalendarDateSchema).min(1),
  pickupSite: PickupSiteSchema,
  pickupWindow: PickupWindowSchema,
  fileId: id,
  fileVersion: id,
  reference,
  requestedBy: id,
  requestedAt: UtcTimestampSchema,
  version: version.positive(),
  status: z.enum(['REQUESTED', 'APPROVED', 'DECLINED', 'COLLECTED', 'EXPIRED']),
  decidedBy: id.optional(),
  decidedAt: UtcTimestampSchema.optional(),
  reason: reference.optional(),
  stockReserved: z.boolean().optional(),
  passId: id.optional(),
  codeDigest: id.optional(),
  receipt: PassReceiptSchema.optional(),
  requestKey: id.optional(),
});
export type Recovery = z.infer<typeof RecoverySchema>;
export type RecoveryView = Pick<
  Recovery,
  | 'id'
  | 'version'
  | 'grainGrams'
  | 'dates'
  | 'pickupSite'
  | 'pickupWindow'
  | 'requestedAt'
  | 'decidedAt'
> & {
  status: Recovery['status'] | 'EXPIRED';
  stockReserved?: boolean;
  reference?: string;
  fileId?: string;
  reason?: string;
  studentRef?: string;
  studentId?: string;
  campaignId?: string;
  receipt?: Pick<NonNullable<Recovery['receipt']>, 'receiptId' | 'collectedAt'>;
};
export function recoveryStatus(row: Recovery, now: number): RecoveryView['status'] {
  return (row.status === 'APPROVED' || row.status === 'REQUESTED') &&
    Date.parse(row.pickupWindow.endsAt) <= now
    ? 'EXPIRED'
    : row.status;
}
