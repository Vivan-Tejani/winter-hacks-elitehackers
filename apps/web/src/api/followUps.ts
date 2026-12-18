import { useCallback, useEffect, useState } from 'react';
import {
  ReviewDetailSchema,
  ReviewListSchema,
  ReviewSummarySchema,
  type ReviewList,
  type ReviewAction,
  type School,
  type StaffAssignment,
} from '@poshanpass/domain';
import type { StaffSession } from '../auth/staffAuth.js';
import { ApiClientError, apiFetch } from './client.js';

export type StudentRow = ReviewList['items'][number];

function path(schoolId: string) {
  return '/v1/schools/' + encodeURIComponent(schoolId) + '/follow-ups';
}

function forSchool<T extends { schoolId: string }>(report: T, schoolId: string) {
  if (report.schoolId !== schoolId) throw new Error('Unexpected school.');
  return report;
}

export async function readSummary(token: string, schoolId: string, signal: AbortSignal) {
  const response = await apiFetch(path(schoolId) + '?view=summary', { token, signal });
  return forSchool(ReviewSummarySchema.parse(response), schoolId).summary;
}

export async function readStudentList(session: StaffSession, signal: AbortSignal) {
  const options = { token: session.token, signal };
  const { staff, school } = await apiFetch<{ staff: StaffAssignment; school: School | null }>(
    '/v1/me',
    options,
  );
  if (
    !staff.active ||
    staff.role !== 'COORDINATOR' ||
    staff.cognitoSub !== session.cognitoSub ||
    school?.schoolId !== staff.schoolId ||
    school.districtId !== staff.districtId
  ) {
    throw new ApiClientError(403, {
      code: 'FORBIDDEN',
      message: 'School access unavailable.',
      requestId: 'unknown',
    });
  }
  const response = await apiFetch(path(staff.schoolId), options);
  const report = forSchool(ReviewListSchema.parse(response), staff.schoolId);
  return { school, report };
}

export async function readHistory(
  token: string,
  schoolId: string,
  row: StudentRow,
  signal: AbortSignal,
) {
  const response = await apiFetch(path(schoolId) + '/' + encodeURIComponent(row.studentId), {
    token,
    signal,
  });
  const detail = forSchool(ReviewDetailSchema.parse(response), schoolId);
  const { student } = detail;
  if (student.studentId !== row.studentId) throw new Error('Unexpected student.');
  // A campaign may have closed since the list was loaded. Never mix two snapshots.
  if (
    detail.review.version !== row.review.version ||
    student.studentRef !== row.studentRef ||
    student.missedCount !== row.missedCount ||
    student.uncollectedGrams !== row.uncollectedGrams ||
    student.lastMissedAt !== row.lastMissedAt
  ) {
    throw new ApiClientError(404, {
      code: 'NOT_FOUND',
      message: 'Student list changed.',
      requestId: 'unknown',
    });
  }
  return detail;
}

export async function saveAction(
  token: string,
  schoolId: string,
  studentId: string,
  body: ReviewAction,
  key: string,
) {
  const result = await apiFetch<{ schoolId: string; studentId: string; version: number }>(
    path(schoolId) + '/' + encodeURIComponent(studentId) + '/actions',
    {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': key },
      body,
    },
  );
  if (
    result.schoolId !== schoolId ||
    result.studentId !== studentId ||
    result.version !== body.expectedVersion + 1
  )
    throw new Error('Unexpected review result.');
}

/** Each mounted section owns its request. Closing a row discards the entire history. */
export function useFollowUpRead<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    load: typeof load;
    data?: T;
    error?: number;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(
      (data) => {
        if (!signal.aborted) setResult({ load, data });
      },
      (err) => {
        if (!signal.aborted)
          setResult({
            load,
            error:
              err instanceof ApiClientError
                ? err.code === 'STALE_VERSION'
                  ? 404
                  : err.statusCode
                : 0,
          });
      },
    );
    return () => controller.abort();
  }, [load, attempt]);

  function retry() {
    setResult(null);
    setAttempt((value) => value + 1);
  }

  const invalidate = useCallback((error: number) => setResult({ load, error }), [load]);
  const current = result?.load === load ? result : null;
  return { data: current?.data, error: current?.error, retry, invalidate };
}
