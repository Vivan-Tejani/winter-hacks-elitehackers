import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  DomainError,
  ReviewDetailSchema,
  reviewState,
  schoolDate,
  transitionReview,
  assertStaffAuthorized,
  type ReviewAction,
  type ReviewEvent,
  type StaffAssignment,
} from '@poshanpass/domain';
import { createHash } from 'node:crypto';
import { buildMissedPickupReport, reviewQueue } from '../reports/followUps.js';
import type { PoshanPassRepository } from '../repos/types.js';

function validateId(id: string): void {
  if (!id.trim() || id === '.' || id === '..' || /[\/\\\x00-\x1f\x7f]/.test(id)) {
    throw new DomainError('VALIDATION_ERROR', 'Invalid follow-up path identifier.');
  }
}

export async function getFollowUps(params: {
  repo: PoshanPassRepository;
  staff: StaffAssignment;
  nowMs: number;
  schoolId: string;
  studentId: string | undefined;
  event: Pick<APIGatewayProxyEventV2, 'rawQueryString' | 'queryStringParameters'>;
}) {
  const { repo, staff, nowMs, schoolId, studentId, event } = params;
  validateId(schoolId);
  if (staff.schoolId !== schoolId) {
    throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
  }
  if (studentId !== undefined) validateId(studentId);

  // Raw query pairs preserve duplicate keys that the local server's parameter map collapses.
  const query = event.rawQueryString
    ? [...new URLSearchParams(event.rawQueryString)]
    : Object.entries(event.queryStringParameters ?? {});
  if (query.length > 0) {
    const [key, value] = query[0]!;
    if (studentId !== undefined || query.length !== 1 || key !== 'view' || value !== 'summary') {
      throw new DomainError('VALIDATION_ERROR', 'Unsupported follow-up query.');
    }
    return reviewQueue({ repo, staff, nowMs }, true);
  }

  if (studentId === undefined) return reviewQueue({ repo, staff, nowMs }, false);
  const closureTimes = new Map<string,string>();
  const report = await buildMissedPickupReport({ repo, staff, nowMs, closureTimes });

  const student = report.items.find((row) => row.studentId === studentId);
  if (!student) throw new DomainError('NOT_FOUND', 'No matching missed pickup found.');
  const saved = await repo.getReview(schoolId, studentId);
  const events = await repo.listReviewEvents(schoolId, studentId);
  if (
    events.length !== (saved?.version ?? 0) ||
    events.some((e, i) => e.version !== i + 1 || e.studentId !== studentId)
  ) {
    throw new DomainError('STALE_VERSION', 'Review history changed. Refresh the list.');
  }
  const state = reviewState(
    saved,
    student.history.map((h) => h.campaignId),
    staff.cognitoSub,
    schoolDate(nowMs),
    closureTimes,
  );
  return ReviewDetailSchema.parse({
    schoolId,
    generatedAt: report.generatedAt,
    student,
    ...state,
    activity: events.map((e) => ({ ...e, byMe: e.actor === staff.cognitoSub })),
  });
}

export async function saveFollowUp(params: {
  repo: PoshanPassRepository;
  staff: StaffAssignment;
  schoolId: string;
  studentId: string;
  nowMs: number;
  input: ReviewAction;
  key: string | undefined;
}) {
  const { repo, staff, schoolId, studentId, nowMs, input, key } = params;
  validateId(schoolId);
  validateId(studentId);
  if (schoolId !== staff.schoolId) throw new DomainError('FORBIDDEN', 'School access unavailable.');
  const school = await repo.getSchool(schoolId);
  if (!school) throw new DomainError('FORBIDDEN', 'School access unavailable.');
  assertStaffAuthorized(staff, 'follow-ups:write', school);
  if (!key || !/^[a-zA-Z0-9_-]{8,128}$/.test(key))
    throw new DomainError('VALIDATION_ERROR', 'A valid Idempotency-Key is required.');
  const actor = staff.cognitoSub;
  const version = input.expectedVersion + 1;
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ ...input, seenCampaignIds: [...input.seenCampaignIds].sort() }))
    .digest('hex');
  const checkReplay = async () => {
    const existing = await repo.getReviewEvent(schoolId, studentId, version);
    if (!existing) return false;
    if (existing.key !== key || existing.actor !== actor || existing.fingerprint !== fingerprint)
      throw new DomainError('STALE_VERSION', 'This review has changed. Refresh the list.');
    return true;
  };
  const result = { schoolId, studentId, version };
  if (await checkReplay()) return result;
  const saved = await repo.getReview(schoolId, studentId);
  if ((saved?.version ?? 0) !== input.expectedVersion) {
    // An identical request may have committed between the event and record reads.
    if (await checkReplay()) return result;
    throw new DomainError('STALE_VERSION', 'This review has changed. Refresh the list.');
  }
  const report = await buildMissedPickupReport({ repo, staff, nowMs });
  const student = report.items.find((row) => row.studentId === studentId);
  if (!student) throw new DomainError('NOT_FOUND', 'No matching missed pickup found.');
  const record = transitionReview(
    saved,
    input,
    studentId,
    actor,
    nowMs,
    student.history.map((h) => h.campaignId),
  );
  const event: ReviewEvent = {
    studentId,
    version,
    actor,
    key,
    fingerprint,
    at: record.updatedAt,
    action: input.action,
    reason: record.reason,
    dueDate: record.dueDate,
    outcome: record.outcome,
    seenIds: record.seenIds,
  };
  if (!(await repo.saveReview(schoolId, record, event)) && !(await checkReplay())) {
    throw new DomainError('STALE_VERSION', 'This review has changed. Refresh the list.');
  }
  return result;
}
