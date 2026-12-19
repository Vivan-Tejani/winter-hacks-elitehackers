import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api/client.js';
import { useFollowUpRead } from '../api/followUps.js';
import { formatIst } from '../lib/ist.js';
import ui from '../pages/Intervention.module.css';
import styles from '../pages/StaffShell.module.css';

const labels = {
  queued: 'Queued', sending: 'Sending', retry: 'Retry scheduled', simulated: 'Simulated',
  skipped: 'Skipped', failed: 'Failed', unknown: 'Delivery unknown', accepted: 'Accepted by AWS',
  carrier: 'Carrier accepted', delivered: 'Delivered',
};
const reasons = {
  'no-contact': 'No guardian contact', changed: 'Contact changed since pickup',
  unreadable: 'Contact unavailable', expired: 'Receipt too old', rejected: 'Send rejected',
  delivery: 'Delivery failed', uncertain: 'Delivery could not be confirmed',
};

interface Student {
  studentId: string;
  studentRef: string;
  language?: 'en' | 'hi';
  masked?: string;
}
interface Inbox {
  mode: 'off' | 'live' | 'simulate';
  students: Student[];
  messages: {
    id: string;
    source: 'campaign' | 'recovery';
    studentRef: string;
    receiptId: string;
    collectedAt: string;
    masked?: string;
    status: keyof typeof labels;
    reason?: keyof typeof reasons;
    language?: string;
    body?: string;
  }[];
}

const endpoint = '/v1/receipt-sms';

export function ReceiptSms({ token }: { token: string }) {
  const { data, error, retry } = useFollowUpRead(useCallback(
    (signal: AbortSignal) => apiFetch<Inbox>(endpoint, { token, signal }), [token],
  ));
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState('');
  const student = data?.students.find(s => s.studentId === selected) ?? data?.students[0];
  const pending = data?.messages.some(m => ['queued', 'sending', 'retry', 'accepted'].includes(m.status));
  useEffect(() => {
    if (editing || !pending) return;
    const timeout = window.setTimeout(retry, data?.mode === 'simulate' ? 1000 : 30000);
    return () => window.clearTimeout(timeout);
  }, [editing, pending, data, retry]);

  return (
    <section className={styles.card} aria-label="SMS receipts">
      <div className={styles.pageHead}>
        <h2>SMS receipts</h2>
        {data && data.mode !== 'off' && (
          <div className={styles.nav}>
            {!editing && <button className={styles.linkButton} onClick={retry}>Refresh SMS</button>}
            <button className={styles.buttonSecondary} aria-expanded={editing} onClick={() => {
              setEditing(!editing);
              setNotice('');
            }}>{editing ? 'Close contacts' : 'Guardian contacts'}</button>
          </div>
        )}
      </div>
      {error !== undefined ? (
        <p role="alert">Unable to load SMS receipts. <button className={styles.linkButton} onClick={retry}>Retry</button></p>
      ) : !data ? <p role="status">Loading SMS receipts…</p> : data.mode === 'off' ? (
        <p className={styles.muted}>Receipt SMS is disabled for this deployment.</p>
      ) : (
        <>
          <p className={styles.muted}>{data.mode === 'simulate'
            ? 'Demo messages stay in this workspace. Use test numbers only.'
            : 'One receipt is queued per pickup for an opted-in guardian. Check its delivery status below.'}</p>
          {notice && <p role="status" className={styles.successBox}>{notice}</p>}
          {editing && (student ? (
            <div className={styles.stack}>
              <label className={styles.label}>Student
                <select className={styles.input} value={student.studentId} onChange={event => setSelected(event.target.value)}>
                  {data.students.map(s => <option key={s.studentId} value={s.studentId}>
                    {s.studentRef} · {s.masked ?? 'No contact'}
                  </option>)}
                </select>
              </label>
              <ContactForm key={student.studentId} student={student} token={token}
                saved={message => { setEditing(false); setNotice(message); retry(); }} />
            </div>
          ) : <p>No active students.</p>)}
          <div className={ui.rows} aria-live="polite">
            {!data.messages.length && <p>New pickup and recovery receipts will appear here.</p>}
            {data.messages.map(m => (
              <article key={m.id} className={ui.smsRow}>
                <div className={styles.pageHead}>
                  <h3>{m.studentRef} · {m.source === 'recovery' ? 'Recovery' : 'Pickup'}</h3>
                  <span className={styles.pill + ' ' + (m.status === 'delivered' ? styles.toneOk
                    : m.status === 'failed' ? styles.toneDanger : m.status === 'skipped' || m.status === 'unknown'
                      ? styles.toneWarn : styles.toneInfo)}>{labels[m.status]}</span>
                </div>
                <p className={styles.muted}>{formatIst(m.collectedAt)}{m.masked && ' · ' + m.masked}</p>
                {m.reason && <p>{reasons[m.reason]}</p>}
                {m.body && <details>
                  <summary>View SMS · {m.language === 'hi' ? 'Hindi' : 'English'}</summary>
                  <p lang={m.language}>{m.body}</p>
                </details>}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function ContactForm({ student, token, saved }: {
  student: Student; token: string; saved: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [remove, setRemove] = useState(false);
  async function update(values?: FormData) {
    setBusy(true);
    setError(false);
    const body = values
      ? { action: 'save', studentId: student.studentId, phone: values.get('phone'),
          language: values.get('language'), optedIn: values.has('consent') }
      : { action: 'remove', studentId: student.studentId };
    try {
      await apiFetch(endpoint, { token, method: 'POST', body });
      saved((values ? 'Contact saved for ' : 'Contact removed for ') + student.studentRef + '.');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={styles.stack} onSubmit={event => {
      event.preventDefault();
      if (!busy && !remove) void update(new FormData(event.currentTarget));
    }}>
      {remove ? (
        <div className={styles.nav}>
          <p>Stop future SMS receipts for {student.studentRef}?</p>
          <button type="button" disabled={busy} className={styles.buttonPrimary} onClick={() => void update()}>Confirm removal</button>
          <button type="button" disabled={busy} className={styles.buttonSecondary} onClick={() => setRemove(false)}>Cancel</button>
        </div>
      ) : (
        <>
          <div className={ui.pair}>
            <label className={styles.label}>Guardian mobile number
              <input className={styles.input} type="tel" name="phone" autoComplete="off" required pattern="[6-9][0-9]{9}" maxLength={10}
                placeholder="10-digit Indian number" />
            </label>
            <label className={styles.label}>SMS language
              <select className={styles.input} name="language" defaultValue={student.language ?? 'hi'}>
                <option value="hi">Hindi</option><option value="en">English</option>
              </select>
            </label>
          </div>
          <label className={styles.checkboxLabel}>
            <input type="checkbox" required name="consent" />
            The guardian agreed to receive SMS receipts at this number.
          </label>
          <div className={styles.nav}>
            <button className={styles.buttonPrimary} disabled={busy}>Save contact</button>
            {student.masked && <button className={styles.buttonSecondary} type="button"
              disabled={busy} onClick={() => setRemove(true)}>Remove contact</button>}
          </div>
        </>
      )}
      {error && <p role="alert" className={styles.errorBox}>Could not update the contact. Please retry.</p>}
    </form>
  );
}
