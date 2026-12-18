import { expect, it } from 'vitest';
import { ReviewActionSchema, reviewState, schoolDate, transitionReview } from '../src/index.js';

const now = Date.parse('2026-12-18T18:30:00Z');
const ids = ['jan', 'dec'];
const start = { action: 'START', expectedVersion: 0, seenCampaignIds: ids } as const;
const first = transitionReview(undefined, start, 's', 'me', now, ids);
const attempt = {
  action: 'ATTEMPT',
  expectedVersion: 1,
  seenCampaignIds: ids,
  reason: 'TRAVEL',
  dueDate: '2026-12-20',
} as const;
const next = transitionReview(first, attempt, 's', 'me', now, ids);
const finish = {
  action: 'COMPLETE',
  expectedVersion: 2,
  seenCampaignIds: ids,
  outcome: 'UNREACHABLE',
} as const;
const done = transitionReview(next, finish, 's', 'me', now, ids);
it('checks IST midnight and allows a next check today but never yesterday', () => {
  expect(schoolDate(now - 1)).toBe('2026-12-18');
  expect(first.dueDate).toBe('2026-12-19');
  expect(() =>
    transitionReview(first, { ...attempt, dueDate: '2026-12-18' }, 's', 'me', now, ids),
  ).toThrow(/later date/);
  expect(reviewState(next, ids, 'me', '2026-12-20').review.overdue).toBe(false);
  expect(reviewState(next, ids, 'me', '2026-12-21').review.overdue).toBe(true);
});
it('requires an attempt in this review and an active owner', () => {
  expect(() =>
    transitionReview(first, { ...finish, expectedVersion: 1 }, 's', 'me', now, ids),
  ).toThrow(/attempt/);
  expect(() => transitionReview(first, attempt, 's', 'other', now, ids)).toThrow(/assigned/);
  expect(() =>
    transitionReview(done, { ...start, expectedVersion: 3 }, 's', 'me', now, ids),
  ).toThrow(/unavailable/);
  expect(ReviewActionSchema.safeParse({ ...attempt, owner: 'other' }).success).toBe(false);
  expect(ReviewActionSchema.safeParse({ ...attempt, dueDate: '2026-02-30' }).success).toBe(false);
  expect(ReviewActionSchema.safeParse({ ...start, seenCampaignIds: ['jan', 'jan'] }).success).toBe(
    false,
  );
});
it('reopens only for new missed campaign IDs and resets past outcomes without losing the version', () => {
  expect(reviewState(done, ['dec', 'jan'], 'me', '2027-01-01').review.status).toBe('REVIEWED');
  const more = [...ids, 'third'];
  expect(reviewState(next, more, 'me', '2027-01-01')).toMatchObject({
    review: { status: 'IN_PROGRESS', mine: true },
    newCampaignIds: ['third'],
  });
  expect(reviewState(done, more, 'me', '2027-01-01')).toMatchObject({
    review: {
      status: 'NEW',
      version: 3,
      attempted: false,
      reason: 'UNKNOWN',
      mine: false,
      dueDate: null,
      outcome: null,
      newCount: 1,
    },
    newCampaignIds: ['third'],
  });
  const reopened = transitionReview(
    done,
    { ...start, expectedVersion: 3, seenCampaignIds: more },
    's',
    'other',
    now,
    more,
  );
  expect(reopened.reviewedIds).toEqual(ids);
  expect(() =>
    transitionReview(
      reopened,
      { ...finish, expectedVersion: 4, seenCampaignIds: more },
      's',
      'other',
      now,
      more,
    ),
  ).toThrow(/attempt/);
  expect(() => transitionReview(next, finish, 's', 'me', now, ['jan', 'third'])).toThrow(/changed/);
});
