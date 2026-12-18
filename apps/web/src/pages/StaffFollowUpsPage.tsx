import { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { readStudentList, useFollowUpRead, type StudentRow } from '../api/followUps.js';
import type { StaffSession } from '../auth/staffAuth.js';
import { AwaitingClosure, emptyMessage, FollowUpError } from '../components/FollowUpStatus.js';
import { MissedPickupHistory } from '../components/MissedPickupHistory.js';
import { formatGrams } from '../lib/format.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';
import ui from './StaffFollowUps.module.css';

const lastMissedDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

export function StaffFollowUpsPage() {
  usePageTitle('Missed pickups');
  const { session } = useStaffAuth();
  if (session?.role !== 'COORDINATOR') {
    return (
      <div className={styles.errorBox} role="alert">
        Only a school coordinator can view student pickup histories.{' '}
        <Link to="/staff">Back to campaigns</Link>
      </div>
    );
  }
  return <StudentList session={session} />;
}

function StudentList({ session }: { session: StaffSession }) {
  const load = useCallback((signal: AbortSignal) => readStudentList(session, signal), [session]);
  const { data, error: status, retry, invalidate } = useFollowUpRead(load);
  const { reviewTarget } = useStaffAuth();
  const [selected, setSelected] = useState<string | null>(reviewTarget.current);
  useEffect(() => {
    reviewTarget.current = null;
  }, [reviewTarget]);

  const [filter, setFilter] = useState('Needs follow-up');
  const [message, setMessage] = useState('');
  const rows =
    data?.report.items.filter(
      ({ review }) =>
        filter === 'All' || (filter === 'Reviewed') === (review.status === 'REVIEWED'),
    ) ?? [];

  function refresh() {
    setMessage('');
    setSelected(null);
    retry();
  }

  const summary = data?.report.summary;
  const empty = summary && emptyMessage(summary);
  return (
    <section className={styles.stack} aria-labelledby="follow-ups-heading">
      <div>
        <h1 id="follow-ups-heading">Missed pickups</h1>
        {data && <p className={styles.muted}>{data.school.displayName}</p>}
      </div>
      {message && data && (
        <div role="status" className={styles.successBox}>
          {message}
        </div>
      )}
      {status !== undefined ? (
        <FollowUpError status={status} retry={refresh} />
      ) : !data || !summary ? (
        <p role="status" className={styles.muted}>
          Loading students…
        </p>
      ) : (
        <div className={styles.card + ' ' + ui.list}>
          <div className={ui.listHead}>
            <div className={ui.metrics}>
              <h2>
                {empty ?? (
                  <>
                    {summary.totalAffectedStudents}{' '}
                    {summary.totalAffectedStudents === 1 ? 'student' : 'students'}
                  </>
                )}
              </h2>
              {!empty && (
                <>
                  <span className={styles.muted}>
                    {summary.totalMissedPickups} missed{' '}
                    {summary.totalMissedPickups === 1 ? 'pickup' : 'pickups'}
                  </span>
                  <span className={styles.muted}>
                    {formatGrams(summary.totalUncollectedGrams)} uncollected at closure
                  </span>
                </>
              )}
              <span className={styles.hint}>All closed campaigns</span>
            </div>
            {!empty && (
              <div role="group" aria-label="Filter follow-ups" className={ui.filters}>
                {['Needs follow-up', 'Reviewed', 'All'].map((label, index) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={filter === label}
                    onClick={() => {
                      setFilter(label);
                      setSelected(null);
                      setMessage('');
                    }}
                  >
                    {label} ·{' '}
                    {
                      [
                        summary.openStudents,
                        summary.reviewedStudents,
                        summary.totalAffectedStudents,
                      ][index]
                    }
                  </button>
                ))}
              </div>
            )}
            {summary.overdueStudents > 0 && filter !== 'Reviewed' && (
              <p className={styles.hint}>Overdue first, then most missed pickups.</p>
            )}
            <AwaitingClosure count={summary.awaitingClosureCount} />
          </div>
          {!empty && !rows.length && (
            <p className={ui.empty}>
              {filter === 'Reviewed' ? 'No reviews completed yet.' : 'All follow-ups reviewed.'}
            </p>
          )}
          {!empty && rows.length > 0 && (
            <>
              <div className={ui.columns + ' ' + ui.labels} aria-hidden="true">
                <span>Student</span>
                <span>Missed</span>
                <span>Uncollected</span>
                <span>Last missed</span>
              </div>
              {rows.map((row) => (
                <Student
                  key={row.studentId}
                  row={row}
                  schoolId={data.school.schoolId}
                  token={session.token}
                  open={selected === row.studentId}
                  onToggle={() => {
                    setMessage('');
                    setSelected(selected === row.studentId ? null : row.studentId);
                  }}
                  onInvalid={invalidate}
                  onSaved={(complete) => {
                    setMessage(
                      row.studentRef +
                        (complete
                          ? ' reviewed. Collection totals are unchanged.'
                          : ' · Follow-up saved.'),
                    );
                    if (complete)
                      setSelected((current) => (current === row.studentId ? null : current));
                    retry();
                  }}
                />
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}

interface StudentProps {
  row: StudentRow;
  schoolId: string;
  token: string;
  open: boolean;
  onToggle: () => void;
  onInvalid: (status: number) => void;
  onSaved: (complete: boolean) => void;
}

function Student({ row, schoolId, token, open, onToggle, onInvalid, onSaved }: StudentProps) {
  const id = useId();
  return (
    <div className={ui.student}>
      <button
        type="button"
        className={ui.columns + ' ' + ui.row}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
      >
        <span className={ui.reference}>
          <strong>{row.studentRef}</strong>
          {row.isRepeat && <span className={styles.pill + ' ' + styles.toneWarn}>Repeat</span>}
        </span>
        <span>
          {row.missedCount}
          <span className={ui.fieldLabel}>
            {' '}
            missed {row.missedCount === 1 ? 'pickup' : 'pickups'}
          </span>
        </span>
        <span>
          {formatGrams(row.uncollectedGrams)}
          <span className={ui.fieldLabel}> uncollected</span>
        </span>
        <span className={ui.date}>
          <span className={ui.fieldLabel}>Last missed </span>
          <time dateTime={row.lastMissedAt}>
            {lastMissedDate.format(new Date(row.lastMissedAt))}
          </time>
        </span>
        <span className={ui.reviewLine}>
          <span
            className={
              styles.pill +
              ' ' +
              (row.review.status === 'REVIEWED'
                ? styles.toneOk
                : row.review.overdue
                  ? styles.toneDanger
                  : styles.toneInfo)
            }
          >
            {row.review.status === 'NEW'
              ? 'New'
              : row.review.status === 'REVIEWED'
                ? 'Reviewed'
                : 'In progress'}
          </span>
          {row.review.dueDate && (
            <span>
              {row.review.status === 'NEW'
                ? 'Unassigned'
                : row.review.mine
                  ? 'You'
                  : 'Another coordinator'}{' '}
              · {row.review.overdue ? 'Overdue' : 'Due'}{' '}
              {lastMissedDate.format(new Date(row.review.dueDate))}
            </span>
          )}
          {row.review.newCount > 0 && (
            <span>
              {row.review.newCount} new since{' '}
              {row.review.status === 'NEW' ? 'review' : 'last check'}
            </span>
          )}
        </span>
        <span className={ui.action}>
          {open ? 'Hide history' : 'View history'}
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <path
              d="M5 7.5l5 5 5-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>
      <div id={id} hidden={!open} className={ui.history}>
        {open && (
          <MissedPickupHistory
            row={row}
            schoolId={schoolId}
            token={token}
            onInvalid={onInvalid}
            onSaved={onSaved}
          />
        )}
      </div>
    </div>
  );
}
