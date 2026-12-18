import { useCallback, useEffect, useState } from 'react';
import { ReceiptSms } from '../components/ReceiptSms.js';
import { Link } from 'react-router-dom';
import type { Alert, Inbox, RecoveryView } from '@poshanpass/domain';
import { apiFetch } from '../api/client.js';
import { useFollowUpRead } from '../api/followUps.js';
import type { StaffSession } from '../auth/staffAuth.js';
import { formatIst } from '../lib/ist.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';
import ui from './Intervention.module.css';

const labels = {
  NEW: 'New missed pickup',
  DUE: 'Due today',
  OVERDUE: 'Overdue',
  ESCALATED: 'Escalated',
  URGENT: 'Urgent',
};

function useInbox(session: StaffSession) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const refresh = () => setTick((v) => v + 1);
    const timer = window.setInterval(refresh, 300000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return useFollowUpRead(
    useCallback(
      (signal: AbortSignal) =>
        apiFetch<Inbox>('/v1/notifications', { token: session.token, signal }),
      [session.token, tick],
    ),
  );
}

function NotificationLink({ session }: { session: StaffSession }) {
  const { data, error } = useInbox(session);
  const count =
    data &&
    (session.role === 'COORDINATOR'
      ? data.alerts.length
      : data.schools.reduce((n, s) => n + s.escalated, 0));
  return (
    <Link className={ui.task} to="/staff/notifications">
      <h2>{session.role === 'COORDINATOR' ? 'Notifications' : 'District monitoring'}</h2>
      <span className={styles.muted}>
        {error !== undefined
          ? 'Check notification service'
          : count === undefined
            ? 'Checking…'
            : session.role === 'APPROVER'
              ? count + ' escalated'
              : count === 1
                ? '1 active reminder'
                : count + ' active reminders'}
      </span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}

export function StaffTasks({ session }: { session: StaffSession }) {
  const { data, error } = useFollowUpRead(
    useCallback(
      (signal: AbortSignal) =>
        apiFetch<{ items: RecoveryView[] }>('/v1/recoveries', { token: session.token, signal }),
      [session.token],
    ),
  );
  const pending = data?.items.filter((row) => row.status === 'REQUESTED').length;
  const issued = data?.items.filter((row) => row.status === 'APPROVED').length;
  return (
    <div className={styles.card + ' ' + ui.tasks}>
      {session.role !== 'OPERATOR' && <NotificationLink session={session} />}
      <Link className={ui.task} to="/staff/recoveries">
        <h2>Recovery pickups</h2>
        <span className={styles.muted}>
          {error !== undefined
            ? 'Check recovery service'
            : !data
              ? 'Checking…'
              : session.role === 'OPERATOR'
                ? issued + ' approved'
                : pending + ' awaiting approval · ' + issued + ' approved'}
        </span>
        <span aria-hidden="true">→</span>
      </Link>
    </div>
  );
}

export function NotificationsPage() {
  usePageTitle('Notifications');
  const { session } = useStaffAuth();
  if (!session || session.role === 'OPERATOR')
    return (
      <p role="alert" className={styles.errorBox}>
        Only coordinators and approvers can view reminders.
      </p>
    );
  return <Notifications session={session} />;
}

function Notifications({ session }: { session: StaffSession }) {
  const { data, error, retry } = useInbox(session);
  const [showSms, setShowSms] = useState(false);
  const [past, setPast] = useState(false);
  const coordinator = session.role === 'COORDINATOR';
  const alerts = data && (past ? data.history : data.alerts);
  const sum = (field: 'open' | 'overdue' | 'escalated' | 'urgent') =>
    data?.schools.reduce((n, s) => n + s[field], 0);
  return (
    <section className={styles.stack}>
      <div className={styles.pageHead}>
        <div>
          <h1>{coordinator ? 'Notifications' : 'District monitoring'}</h1>
          <p className={styles.muted}>
            {coordinator ? data?.schools[0]?.name : 'Assigned schools · Follow-up totals only'}
          </p>
        </div>
        <div className={styles.nav}>
          {coordinator && <button className={styles.buttonSecondary} onClick={() => setShowSms(!showSms)}>
            {showSms ? 'Show reminders' : 'SMS receipts'}
          </button>}
          {!showSms && <button className={styles.buttonSecondary} onClick={retry}>Refresh</button>}
        </div>
      </div>
      {showSms && coordinator ? <ReceiptSms token={session.token} /> : error !== undefined ? (
        <div role="alert" className={styles.errorBox}>
          Unable to load reminders.{' '}
          <button className={styles.linkButton} onClick={retry}>
            Retry
          </button>
        </div>
      ) : !data ? (
        <p role="status">Checking reviews…</p>
      ) : (
        <>
          <div className={styles.card}>
            <dl className={styles.facts}>
              <div>
                <dt>Open reviews</dt>
                <dd className={styles.big}>{sum('open')}</dd>
              </div>
              <div>
                <dt>Overdue</dt>
                <dd className={styles.big}>{sum('overdue')}</dd>
              </div>
              <div>
                <dt>Escalated</dt>
                <dd className={styles.big}>{sum('escalated')}</dd>
              </div>
              <div>
                <dt>Urgent</dt>
                <dd className={styles.big}>{sum('urgent')}</dd>
              </div>
            </dl>
          </div>
          <div className={styles.card}>
            <div className={styles.pageHead}>
              <h2>
                {coordinator
                  ? past
                    ? 'Reminder history'
                    : 'Needs attention'
                  : 'Schools with escalations · ' +
                    data.schools.filter((s) => s.escalated > 0).length}
              </h2>
              {coordinator && (
                <button className={styles.linkButton} onClick={() => setPast(!past)}>
                  {past ? 'Show active reminders' : 'View reminder history'}
                </button>
              )}
            </div>
            <p className={styles.muted}>
              Daily check at 8 am IST. Escalated after {data.escalationDays} overdue days and urgent
              after {data.urgentDays}. Urgent cases count toward escalations.
            </p>
            <p className={styles.hint}>
              Unstarted reviews are due on the day the missed campaign closes. A scheduled check
              records reminders for that day.
            </p>
            {coordinator ? (
              <div className={ui.rows}>
                {!alerts?.length && (
                  <p>{past ? 'No reminders recorded yet.' : 'No reminders due.'}</p>
                )}
                {alerts?.map((alert) => (
                  <Reminder key={alert.id} alert={alert} past={past} />
                ))}
              </div>
            ) : (
              <div className={ui.rows}>
                {data.schools.map((s) => (
                  <div key={s.schoolId} className={styles.pastRow}>
                    <div>
                      <h3>{s.name}</h3>
                      <p className={styles.muted}>
                        {s.open} open · {s.overdue} overdue · {s.escalated} escalated · {s.urgent}{' '}
                        urgent
                      </p>
                    </div>
                    <span
                      className={
                        styles.pill +
                        ' ' +
                        (s.urgent
                          ? styles.toneDanger
                          : s.escalated
                            ? styles.toneWarn
                            : styles.toneInfo)
                      }
                    >
                      {s.urgent ? 'Urgent' : s.escalated ? 'Escalated' : 'Monitoring'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Reminder({ alert, past }: { alert: Alert; past: boolean }) {
  const { reviewTarget } = useStaffAuth();
  return (
    <article className={styles.pastRow}>
      <div>
        <h3>
          {alert.studentRef} · {labels[alert.kind]}{' '}
          {alert.repeat && <span className={styles.pill + ' ' + styles.toneWarn}>Repeat</span>}
        </h3>
        <p className={styles.muted}>
          {past
            ? formatIst(alert.at)
            : alert.daysLate
              ? alert.daysLate + ' ' + (alert.daysLate === 1 ? 'day' : 'days') + ' overdue'
              : 'Check the pickup history'}
        </p>
        <details className={styles.hint}>
          <summary>Message preview · simulated</summary>
          <p>
            PoshanPass · Please check the follow-up for {alert.studentRef}. {labels[alert.kind]}.
            Open the school dashboard for details.
          </p>
          <p>No SMS or call was sent.</p>
        </details>
      </div>
      {!past && (
        <Link
          to="/staff/follow-ups"
          onClick={() => {
            reviewTarget.current = alert.studentId;
          }}
          className={styles.buttonSecondary}
        >
          Open review
        </Link>
      )}
    </article>
  );
}
