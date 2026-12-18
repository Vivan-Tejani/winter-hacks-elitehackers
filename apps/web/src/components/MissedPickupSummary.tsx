import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { readSummary, useFollowUpRead } from '../api/followUps.js';
import type { StaffSession } from '../auth/staffAuth.js';
import { formatGrams } from '../lib/format.js';
import styles from '../pages/StaffShell.module.css';
import ui from '../pages/StaffFollowUps.module.css';
import { AwaitingClosure, emptyMessage, FollowUpError } from './FollowUpStatus.js';

export function MissedPickupSummary({
  session,
  schoolId,
}: {
  session: StaffSession;
  schoolId: string;
}) {
  const load = useCallback(
    (signal: AbortSignal) => readSummary(session.token, schoolId, signal),
    [session.token, schoolId],
  );
  const { data, error, retry } = useFollowUpRead(load);
  if (error !== undefined) return <FollowUpError status={error} retry={retry} />;
  if (!data)
    return (
      <p className={styles.muted} role="status">
        Loading missed pickups…
      </p>
    );

  const {
    totalAffectedStudents: students,
    repeatMissStudents: repeats,
    totalMissedPickups: passes,
  } = data;
  const empty = emptyMessage(data);
  return (
    <section className={styles.card + ' ' + styles.campaignRow} aria-label="Missed pickups">
      <div className={ui.summary}>
        {!empty && (
          <span className={ui.icon} aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="26"
              height="26"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <circle cx="9" cy="7" r="4" />
              <path d="M2 20v-1a6 6 0 0 1 6-6h2" />
              <circle cx="17" cy="16" r="5" />
              <path d="M17 13.5V16l1.7 1" />
            </svg>
          </span>
        )}
        <div>
          <p className={styles.hint}>All closed campaigns</p>
          <h2>
            {empty ?? (
              <>
                {students} {students === 1 ? 'student' : 'students'} missed a pickup
              </>
            )}
          </h2>
          {!empty && (
            <p className={styles.muted}>
              {repeats > 0 && (
                <>
                  {repeats} {repeats === 1 ? 'student' : 'students'} missed more than once ·{' '}
                </>
              )}
              {passes} uncollected {passes === 1 ? 'pass' : 'passes'} ·{' '}
              {formatGrams(data.totalUncollectedGrams)}
            </p>
          )}
          {!empty && (
            <p className={ui.progress}>
              {data.openStudents === 0
                ? 'All follow-ups reviewed'
                : data.openStudents +
                  (data.openStudents === 1
                    ? ' student needs follow-up'
                    : ' students need follow-up')}
              {data.reviewedStudents > 0 &&
                data.openStudents > 0 &&
                ' · ' + data.reviewedStudents + ' reviewed'}
              {data.overdueStudents > 0 && ' · ' + data.overdueStudents + ' overdue'}
            </p>
          )}
          <AwaitingClosure count={data.awaitingClosureCount} />
        </div>
      </div>
      {session.role === 'COORDINATOR' && !empty && (
        <Link to="/staff/follow-ups" className={styles.buttonPrimary + ' ' + ui.action}>
          View students
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
            <path
              d="M4 10h11M10.5 5.5 15 10l-4.5 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Link>
      )}
    </section>
  );
}
