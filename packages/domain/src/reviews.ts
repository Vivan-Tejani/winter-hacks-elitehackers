import { z } from 'zod';
import { IsoCalendarDateSchema, UtcTimestampSchema } from './dates.js';
import { DomainError } from './errors.js';
import {
  MissedPickupDetailSchema,
  MissedPickupListItemSchema,
  MissedPickupListSchema,
  MissedPickupSummarySchema,
} from './followUps.js';

export const reasons = {
  UNKNOWN: 'Unknown',
  PASS_NOT_RECEIVED: 'Pass not received',
  TIMING: 'Timing conflict',
  TRAVEL: 'Travel difficulty',
  DISPUTED: 'Collection disputed',
} as const;
export const outcomes = {
  GUIDANCE: 'Guidance shared',
  REFERRED: 'Referred for assistance',
  UNREACHABLE: 'Unable to reach',
} as const;
export const actions = {
  START: 'Started follow-up',
  ATTEMPT: 'Contact attempted',
  REACHED: 'Guardian reached',
  COMPLETE: 'Completed review',
} as const;
const reason = z.enum(['UNKNOWN', 'PASS_NOT_RECEIVED', 'TIMING', 'TRAVEL', 'DISPUTED']);
const outcome = z.enum(['GUIDANCE', 'REFERRED', 'UNREACHABLE']);
const ids = z.array(z.string().min(1)).refine((values) => new Set(values).size === values.length);
const version = z.number().int().nonnegative().safe();
const base = z.object({
  expectedVersion: version,
  seenCampaignIds: ids.refine((v) => v.length > 0),
});
const contact = base.extend({ reason, dueDate: IsoCalendarDateSchema });
export const ReviewActionSchema = z.discriminatedUnion('action', [
  base.extend({ action: z.literal('START') }).strict(),
  contact.extend({ action: z.literal('ATTEMPT') }).strict(),
  contact.extend({ action: z.literal('REACHED') }).strict(),
  base.extend({ action: z.literal('COMPLETE'), outcome }).strict(),
]);
export type ReviewAction = z.infer<typeof ReviewActionSchema>;

const fields = z.object({
  version,
  dueDate: IsoCalendarDateSchema.nullable(),
  reason,
  outcome: outcome.nullable(),
  attempted: z.boolean(),
});
export const ReviewRecordSchema = fields.extend({
  studentId: z.string().min(1),
  owner: z.string().min(1),
  status: z.enum(['IN_PROGRESS', 'REVIEWED']),
  updatedAt: UtcTimestampSchema,
  reviewedIds: ids,
  seenIds: ids,
});
export type ReviewRecord = z.infer<typeof ReviewRecordSchema>;
const activity = z.object({
  version,
  action: z.enum(['START', 'ATTEMPT', 'REACHED', 'COMPLETE']),
  at: UtcTimestampSchema,
  reason,
  outcome: outcome.nullable(),
  dueDate: IsoCalendarDateSchema.nullable(),
});
export const ReviewEventSchema = activity.extend({
  studentId: z.string(),
  actor: z.string(),
  seenIds: ids,
  key: z.string(),
  fingerprint: z.string(),
});
export type ReviewEvent = z.infer<typeof ReviewEventSchema>;
const view = fields.extend({
  status: z.enum(['NEW', 'IN_PROGRESS', 'REVIEWED']),
  mine: z.boolean(),
  overdue: z.boolean(),
  newCount: version,
});
export type ReviewView = z.infer<typeof view>;
const counts = MissedPickupSummarySchema.shape.summary.extend({
  openStudents: version,
  reviewedStudents: version,
  overdueStudents: version,
  openRepeatStudents: version,
});
export const ReviewSummarySchema = MissedPickupSummarySchema.extend({ summary: counts });
export const ReviewListSchema = MissedPickupListSchema.extend({
  summary: counts,
  items: z.array(
    MissedPickupListItemSchema.extend({
      review: view.pick({
        status: true,
        version: true,
        mine: true,
        dueDate: true,
        overdue: true,
        newCount: true,
      }),
    }),
  ),
});
export const ReviewDetailSchema = MissedPickupDetailSchema.extend({
  review: view,
  activity: z.array(activity.extend({ byMe: z.boolean() })),
  newCampaignIds: ids,
});
export type ReviewList = z.infer<typeof ReviewListSchema>;
export type ReviewDetail = z.infer<typeof ReviewDetailSchema>;

export function schoolDate(nowMs: number) {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

export function reviewState(
  saved: ReviewRecord | undefined,
  campaignIds: string[],
  actor: string,
  today: string,
  closureTimes?: ReadonlyMap<string, string>,
) {
  const reviewed = new Set(saved?.reviewedIds);
  const fresh = campaignIds.filter((id) => !reviewed.has(id));
  const reopened = saved?.status === 'REVIEWED' && fresh.length > 0;
  const current = reopened ? undefined : saved;
  let dueDate = current?.dueDate ?? null;
  if (!current && closureTimes && fresh.length) {
    // A later missed window must not reset an unstarted review's deadline.
    dueDate = schoolDate(Math.min(...fresh.map(id => Date.parse(closureTimes.get(id)!))));
  }
  const seen = new Set(saved?.seenIds);
  const newCampaignIds = saved ? campaignIds.filter((id) => !seen.has(id)) : [];
  const review: ReviewView = {
    status: current?.status ?? 'NEW',
    version: saved?.version ?? 0,
    mine: current?.status === 'IN_PROGRESS' && current.owner === actor,
    dueDate,
    overdue: dueDate !== null && dueDate < today,
    reason: current?.reason ?? 'UNKNOWN',
    outcome: current?.outcome ?? null,
    attempted: current?.attempted ?? false,
    newCount: reopened ? fresh.length : newCampaignIds.length,
  };
  return { review, newCampaignIds };
}

export function transitionReview(
  saved: ReviewRecord | undefined,
  input: ReviewAction,
  studentId: string,
  actor: string,
  nowMs: number,
  campaignIds: string[],
): ReviewRecord {
  const today = schoolDate(nowMs);
  const { review } = reviewState(saved, campaignIds, actor, today);
  const seen = new Set(input.seenCampaignIds);
  if (
    input.expectedVersion !== review.version ||
    seen.size !== campaignIds.length ||
    campaignIds.some((id) => !seen.has(id))
  ) {
    throw new DomainError(
      'STALE_VERSION',
      'Pickup history or review changed. Refresh before continuing.',
    );
  }
  if (review.status === 'IN_PROGRESS' && !review.mine)
    throw new DomainError('FORBIDDEN', 'Only the assigned coordinator can update this review.');
  if (input.action === 'START' ? review.status !== 'NEW' : review.status !== 'IN_PROGRESS')
    throw new DomainError('INVALID_STATE_TRANSITION', 'This review action is unavailable.');
  if ('dueDate' in input && input.dueDate < today)
    throw new DomainError('INVALID_DATE', 'Choose today or a later date in India.');
  if (input.action === 'COMPLETE' && input.outcome === 'UNREACHABLE' && !review.attempted)
    throw new DomainError('VALIDATION_ERROR', 'Record a contact attempt first.');
  const complete = input.action === 'COMPLETE';
  return ReviewRecordSchema.parse({
    studentId,
    owner: actor,
    updatedAt: new Date(nowMs).toISOString(),
    version: review.version + 1,
    status: complete ? 'REVIEWED' : 'IN_PROGRESS',
    dueDate: complete ? null : input.action === 'START' ? today : input.dueDate,
    outcome: complete ? input.outcome : null,
    attempted: review.attempted || input.action === 'ATTEMPT',
    reason: 'reason' in input ? input.reason : review.reason,
    reviewedIds: complete ? campaignIds : (saved?.reviewedIds ?? []),
    seenIds: campaignIds,
  });
}
