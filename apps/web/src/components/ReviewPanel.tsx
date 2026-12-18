import { useRef, useState, useEffect } from 'react';
import {
  actions,
  reasons,
  outcomes,
  schoolDate,
  type ReviewAction,
  type ReviewDetail,
} from '@poshanpass/domain';
import { ApiClientError } from '../api/client.js';
import { saveAction } from '../api/followUps.js';
import { formatIst, formatCalendarDate } from '../lib/ist.js';
import styles from '../pages/StaffShell.module.css';
import ui from '../pages/StaffFollowUps.module.css';

interface Props {
  detail: ReviewDetail;
  token: string;
  onInvalid: (status: number) => void;
  onSaved: (complete: boolean) => void;
}

export function ReviewPanel({ detail, token, onInvalid, onSaved }: Props) {
  const { review, student, activity } = detail;
  const today = schoolDate(Date.parse(detail.generatedAt));
  const [action, setAction] = useState<'ATTEMPT' | 'REACHED' | 'COMPLETE'>('ATTEMPT');
  const [reason, setReason] = useState(review.reason);
  const [date, setDate] = useState(
    review.dueDate && review.dueDate >= today ? review.dueDate : today,
  );
  const [outcome, setOutcome] = useState<keyof typeof outcomes | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ body: ReviewAction; key: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  // The list remounts after a confirmed save. Keep keyboard users at the active review.
  useEffect(() => {
    if (review.mine && document.activeElement === document.body) form.current?.focus();
  }, [review.mine]);

  function prepare(): ReviewAction {
    const base = {
      expectedVersion: review.version,
      seenCampaignIds: student.history.map((h) => h.campaignId),
    };
    if (review.status === 'NEW') return { ...base, action: 'START' };
    if (action === 'COMPLETE') {
      if (!outcome) throw new Error('Choose an outcome.');
      return { ...base, action, outcome };
    }
    return { ...base, action, reason, dueDate: date };
  }

  async function save() {
    if (busy) return;
    const request = pending ?? { body: prepare(), key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      await saveAction(token, detail.schoolId, student.studentId, request.body, request.key);
      onSaved(request.body.action === 'COMPLETE');
    } catch (err) {
      if (!form.current) return;
      setBusy(false);
      if (err instanceof ApiClientError && err.statusCode < 500) {
        if ([401, 403, 404, 409].includes(err.statusCode)) {
          onInvalid(
            err.statusCode === 409 && err.code !== 'INCONSISTENT_HISTORY' ? 404 : err.statusCode,
          );
          return;
        }
        setPending(null);
        setError(err.message);
      } else {
        setPending(request);
        setError('We could not confirm the save. Retry the same action to check it.');
      }
    }
  }

  return (
    <div className={ui.panel}>
      <h3>Follow-up</h3>
      {review.status === 'REVIEWED' ? (
        <p className={styles.muted}>Review complete · check recovery status below · {review.outcome && outcomes[review.outcome]}</p>
      ) : review.status === 'IN_PROGRESS' && !review.mine ? (
        <p>Another coordinator is responsible for this review.</p>
      ) : (
        <form
          ref={form}
          tabIndex={-1}
          aria-label="Review actions"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {review.status === 'NEW' ? (
            <p className={styles.muted}>
              Assign this review to yourself. The first check is due today.
            </p>
          ) : (
            <fieldset className={ui.fields} disabled={busy || !!pending}>
              <label>
                Action
                <select
                  className={styles.input}
                  value={action}
                  onChange={(e) => setAction(e.target.value as typeof action)}
                >
                  <option value="ATTEMPT">Contact attempted</option>
                  <option value="REACHED">Guardian reached</option>
                  <option value="COMPLETE">Complete review</option>
                </select>
              </label>
              {action === 'COMPLETE' ? (
                <label>
                  Outcome
                  <select
                    required
                    className={styles.input}
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value as typeof outcome)}
                  >
                    <option value="">Choose an outcome</option>
                    {Object.entries(outcomes).map(([key, label]) => (
                      <option
                        key={key}
                        value={key}
                        disabled={key === 'UNREACHABLE' && !review.attempted}
                      >
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    Reason
                    <select
                      className={styles.input}
                      value={reason}
                      onChange={(e) => setReason(e.target.value as typeof reason)}
                    >
                      {Object.entries(reasons).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Next check (IST)
                    <input
                      className={styles.input}
                      required
                      type="date"
                      min={today}
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </label>
                </>
              )}
            </fieldset>
          )}
          {action === 'COMPLETE' && (
            <p className={styles.hint}>
              Completing a review leaves collection totals unchanged.{' '}
              {!review.attempted && 'Record a contact attempt before choosing Unable to reach.'}
            </p>
          )}
          {error && (
            <p role="alert" className={styles.errorBox}>
              {error}
            </p>
          )}
          <button className={styles.buttonPrimary} type="submit" disabled={busy}>
            {busy
              ? 'Saving…'
              : pending
                ? 'Retry save'
                : review.status === 'NEW'
                  ? 'Start follow-up'
                  : action === 'COMPLETE'
                    ? 'Complete review'
                    : 'Save follow-up'}
          </button>
        </form>
      )}
      {activity.length > 0 && (
        <section className={ui.log}>
          <h3>Staff activity</h3>
          {activity.toReversed().map((e) => (
            <div key={e.version}>
              <strong>
                {actions[e.action]}
                {e.outcome && ' · ' + outcomes[e.outcome]}
              </strong>
              <p className={styles.hint}>
                {e.byMe ? 'You' : 'Another coordinator'} · {formatIst(e.at)}
              </p>
              {(e.action === 'ATTEMPT' || e.action === 'REACHED') && (
                <p>
                  {reasons[e.reason]} · Next check {e.dueDate && formatCalendarDate(e.dueDate)}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
