import { StockPanel } from '../components/StockPanel.js';
import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { RecoveryAction, RecoveryView, ReviewDetail, StaffRole } from '@poshanpass/domain';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { apiFetch, ApiClientError } from '../api/client.js';
import { useFollowUpRead } from '../api/followUps.js';
import { DocumentPreview } from '../components/DocumentPreview.js';
import { FilePicker } from '../components/FilePicker.js';
import { formatGrams, formatSchoolDates } from '../lib/format.js';
import { demoPickupWindow, formatIst, istInputToUtc } from '../lib/ist.js';
import { uploadDocument } from '../lib/uploadDocument.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';
import ui from './Intervention.module.css';

function useRecoveries(token: string) {
  return useFollowUpRead(
    useCallback(
      (signal: AbortSignal) =>
        apiFetch<{ items: RecoveryView[] }>('/v1/recoveries', { token, signal }),
      [token],
    ),
  );
}

function post<T>(token: string, body: RecoveryAction, key?: string) {
  return apiFetch<T>('/v1/recoveries', {
    token,
    body,
    method: 'POST',
    headers: key ? { 'Idempotency-Key': key } : {},
  });
}

function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to confirm the action. Refresh to check.',
      );
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

const statusLabels = {
  REQUESTED: 'Awaiting approval',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
  COLLECTED: 'Collected',
  EXPIRED: 'Expired',
};
function Badge({ row }: { row: RecoveryView }) {
  const tone =
    row.status === 'COLLECTED' || row.status === 'APPROVED'
      ? styles.toneOk
      : row.status === 'REQUESTED'
        ? styles.toneInfo
        : styles.toneWarn;
  return <span className={styles.pill + ' ' + tone}>{statusLabels[row.status]}</span>;
}

export function RecoveryRequest({ detail, token }: { detail: ReviewDetail; token: string }) {
  const { data, error, retry } = useRecoveries(token);
  const [selected, setSelected] = useState('');
  const [sent, setSent] = useState(false);
  const { student } = detail;
  return (
    <section className={styles.card + ' ' + ui.rows}>
      <div className={styles.pageHead}>
        <h3>Recovery pickup</h3>
        <Link to="/staff/recoveries">View recoveries</Link>
      </div>
      <p className={styles.muted}>
        A separate recovery order and district approval are required for each missed pickup.
      </p>
      {sent && (
        <p role="status" className={styles.successBox}>
          Request sent for district approval.
        </p>
      )}
      {error !== undefined ? (
        <button className={styles.linkButton} onClick={retry}>
          Retry loading recoveries
        </button>
      ) : !data ? (
        <p>Loading recoveries…</p>
      ) : (
        <div className={ui.rows}>
          {student.history.map((h) => {
            const current = data.items.find(
              (r) => r.studentId === student.studentId && r.campaignId === h.campaignId,
            );
            const allowed =
              !current || current.status === 'DECLINED' || current.status === 'EXPIRED';
            const open = selected === h.campaignId;
            return (
              <div className={styles.pastRow} key={h.campaignId}>
                <div>
                  <strong>
                    {formatSchoolDates(h.approvedWorkingDates)} · {formatGrams(h.grainGrams)}
                  </strong>
                  {current && (
                    <div>
                      <Badge row={current} /> {current.reason}
                    </div>
                  )}
                </div>
                {allowed && (
                  <button
                    className={styles.buttonSecondary}
                    aria-expanded={open}
                    onClick={() => {
                      setSent(false);
                      setSelected(open ? '' : h.campaignId);
                    }}
                  >
                    {open ? 'Cancel request' : current ? 'Request again' : 'Request recovery'}
                  </button>
                )}
                {allowed && open && (
                  <RequestForm
                    token={token}
                    studentId={student.studentId}
                    campaignId={h.campaignId}
                    version={current?.version ?? 0}
                    done={() => {
                      setSelected('');
                      setSent(true);
                      retry();
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RequestForm({
  token,
  studentId,
  campaignId,
  version,
  done,
}: {
  token: string;
  studentId: string;
  campaignId: string;
  version: number;
  done: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const { busy, error, save } = useSave();
  return (
    <form
      className={ui.form}
      onSubmit={(e) => {
        e.preventDefault();
        void save(async () => {
          if (!file) throw new Error('Attach a recovery order.');
          const startsAt = istInputToUtc(start),
            endsAt = istInputToUtc(end);
          if (endsAt <= startsAt || Date.parse(endsAt) <= Date.now())
            throw new Error('Choose an end after the start and in the future.');
          const fileId = await uploadDocument({ file, purpose: 'RECOVERY_ORDER', token });
          await post(token, {
            action: 'REQUEST',
            campaignId,
            studentId,
            fileId,
            reference,
            expectedVersion: version,
            pickupWindow: { startsAt, endsAt, timezone: 'Asia/Kolkata' },
          });
          done();
        });
      }}
    >
      <FilePicker
        id="recovery-order"
        label="Recovery order"
        purpose="RECOVERY_ORDER"
        file={file}
        onChange={setFile}
        onSample={() => setReference('DEMO-R-01')}
      />
      <label>
        Order reference
        <input
          className={styles.input}
          minLength={3}
          maxLength={100}
          required
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      </label>
      <div className={ui.pair}>
        <label>
          Opens (IST)
          <input
            type="datetime-local"
            className={styles.input}
            required
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          Closes (IST)
          <input
            type="datetime-local"
            className={styles.input}
            required
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      <p className={styles.hint}>
        Pickup stays at the original site. Confirm the order covers these hours and the original
        allocation.
      </p>
      {file?.name === 'sample-recovery-order.pdf' && (
        <button type="button" className={styles.linkButton} onClick={() => {
          const window = demoPickupWindow(1);
          setStart(window.start);
          setEnd(window.end);
        }}>Use a demo window open now</button>
      )}
      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}
      <button disabled={busy} className={styles.buttonPrimary}>
        {busy ? 'Submitting…' : 'Submit for recovery approval'}
      </button>
    </form>
  );
}

export function RecoveriesPage() {
  usePageTitle('Recovery pickups');
  const { session } = useStaffAuth();
  return session ? <Register token={session.token} role={session.role} /> : null;
}

function Register({ token, role }: { token: string; role: StaffRole }) {
  const { data, error, retry } = useRecoveries(token);
  const [notice, setNotice] = useState('');
  const rows = data?.items ?? [];
  const completed = rows.filter((r) => r.status === 'COLLECTED');
  const actionable = role === 'APPROVER' ? 'REQUESTED' : 'APPROVED';
  return (
    <section className={styles.stack}>
      <div className={styles.pageHead}>
        <div>
          <h1>Recovery pickups</h1>
          <p className={styles.muted}>
            {role === 'COORDINATOR'
              ? 'Request a pickup from a reviewed student’s history.'
              : role === 'APPROVER'
                ? 'Verify each recovery order before approving a new pickup.'
                : 'Check the family code at your assigned pickup site.'}
          </p>
        </div>
        <div className={styles.nav}>
          {role === 'COORDINATOR' && (
            <Link to="/staff/follow-ups" className={styles.buttonSecondary}>
              View students
            </Link>
          )}
          <button
            className={styles.buttonSecondary}
            onClick={() => {
              setNotice('');
              retry();
            }}
          >
            Refresh
          </button>
        </div>
      </div>
      {error !== undefined ? (
        <p role="alert" className={styles.errorBox}>
          Recovery records unavailable. Refresh to try again.
        </p>
      ) : !data ? (
        <p role="status">Loading recoveries…</p>
      ) : (
        <>
          {notice && (
            <p className={styles.successBox} role="status">
              {notice}
            </p>
          )}
          <div className={styles.card}>
            <dl className={styles.facts}>
              <div>
                <dt>{role === 'APPROVER' ? 'Awaiting approval' : 'Approved pickups'}</dt>
                <dd className={styles.big}>{rows.filter((r) => r.status === actionable).length}</dd>
              </div>
              <div>
                <dt>Recovery handovers</dt>
                <dd className={styles.big}>{completed.length}</dd>
              </div>
              <div>
                <dt>Grain recovered</dt>
                <dd className={styles.big}>
                  {formatGrams(completed.reduce((n, r) => n + r.grainGrams, 0))}
                </dd>
              </div>
            </dl>
            <p className={styles.hint}>
              These handovers are recorded separately. Original campaign totals stay unchanged.
            </p>
          </div>
          {!rows.length && (
            <div className={styles.card + ' ' + styles.empty}>No recovery pickups yet.</div>
          )}
          {rows
            .toSorted((a, b) => Number(b.status === actionable) - Number(a.status === actionable))
            .map((row) => (
              <RecoveryCard
                key={row.id + row.version}
                row={row}
                role={role}
                token={token}
                done={(message) => {
                  setNotice(message);
                  retry();
                }}
              />
            ))}
        </>
      )}
    </section>
  );
}

function RecoveryCard({
  token,
  role,
  row,
  done,
}: {
  token: string;
  role: StaffRole;
  row: RecoveryView;
  done: (message: string) => void;
}) {
  const { busy, error, save } = useSave();
  const [verified, setVerified] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [link, setLink] = useState('');
  const [code, setCode] = useState('');
  const [checked, setChecked] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const key = useRef('');
  const base = { id: row.id, expectedVersion: row.version };
  const decide = () =>
    save(async () => {
      await post(
        token,
        declining
          ? { ...base, action: 'DECLINE', reason }
          : { ...base, action: 'APPROVE', verified: true },
      );
      done(
        declining
          ? 'Request declined.'
          : 'Recovery approved. The coordinator can now open the family pass.',
      );
    });
  const pickup = () =>
    save(async () => {
      const digits = code.replace(/\s/g, '');
      if (!/^\d{10}$/.test(digits)) throw new Error('Enter the 10-digit recovery code.');
      if (!checked) {
        const result = await post<{ studentRef: string }>(token, {
          ...base,
          action: 'CHECK',
          code: digits,
        });
        setChecked(result.studentRef);
        key.current = crypto.randomUUID();
      } else {
        try {
          const result = await post<{ item: RecoveryView; idempotentReplay: boolean }>(
            token,
            { ...base, action: 'REDEEM', code: digits },
            key.current,
          );
          done(
            result.idempotentReplay
              ? 'Original receipt recovered. Do not repeat the handover if grain was already given.'
              : 'New receipt recorded · ' + formatGrams(result.item.grainGrams) + ' · Hand over once.',
          );
        } catch (err) {
          if (!(err instanceof ApiClientError) || err.statusCode >= 500) setUncertain(true);
          throw err;
        }
      }
    });
  return (
    <article className={styles.card + ' ' + styles.stack}>
      <div className={styles.pageHead}>
        <div>
          <h2>
            {row.studentRef ?? 'Recovery ' + row.id.slice(0, 8).toUpperCase()} ·{' '}
            {formatGrams(row.grainGrams)}
          </h2>
          <p className={styles.muted}>School days covered · {formatSchoolDates(row.dates)}</p>
        </div>
        <Badge row={row} />
      </div>
      <div>
        <strong>{row.pickupSite.label}</strong>
        <p>{formatPickupWindow(row.pickupWindow, 'en')} IST</p>
        {row.reference && (
          <p className={styles.muted}>
            Order {row.reference} · Requested {formatIst(row.requestedAt)}
          </p>
        )}
        {row.decidedAt && (
          <p className={styles.muted}>
            {row.reason ? 'Declined' : 'Approved'} {formatIst(row.decidedAt)} {row.reason}
          </p>
        )}
      </div>
      {row.receipt && (
        <section className={`${styles.successBox} ${ui.receipt}`} aria-label="Recovery receipt">
          <div className={ui.receiptHead}>
            <h3>Recovery pickup complete</h3>
            <span className={ui.receiptStamp}>Collected</span>
          </div>
          <p className={ui.receiptAmount}>{formatGrams(row.grainGrams)} <span>handed over</span></p>
          <p>Collected {formatIst(row.receipt.collectedAt)}</p>
          <p>Receipt <code>{row.receipt.receiptId}</code></p>
        </section>
      )}
      {role === 'APPROVER' && row.status === 'REQUESTED' && (
        <StockPanel token={token} siteId={row.pickupSite.siteId} canRecord={false} requiredGrams={row.grainGrams} />
      )}
      {role === 'APPROVER' && row.status === 'EXPIRED' && row.stockReserved && (
        <button type="button" className={styles.buttonSecondary} disabled={busy} onClick={() => void save(async () => {
          await post(token, { ...base, action: 'RELEASE' });
          done('Expired reservation released back to available stock.');
        })}>Release unused stock</button>
      )}
      {role === 'APPROVER' && row.status === 'REQUESTED' && row.fileId && (
        <>
          <DocumentPreview fileId={row.fileId} label="recovery order" token={token} />
          {declining ? (
            <label className={styles.label}>
              Reason for declining (omit personal details)
              <input
                className={styles.input}
                value={reason}
                maxLength={100}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          ) : (
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              I verified the separate order, dates, amount and pickup arrangements.
            </label>
          )}
          <div className={styles.nav}>
            <button
              disabled={busy || (declining ? reason.trim().length < 3 : !verified)}
              className={styles.buttonPrimary}
              onClick={decide}
            >
              {declining ? 'Confirm decline' : 'Approve recovery'}
            </button>
            <button
              disabled={busy}
              className={styles.buttonSecondary}
              onClick={() => setDeclining(!declining)}
            >
              {declining ? 'Cancel' : 'Decline'}
            </button>
          </div>
        </>
      )}
      {role === 'COORDINATOR' && row.status === 'APPROVED' && (
        <div className={styles.cardStack}>
          {link ? (
            <div className={styles.nav}>
              <a className={styles.buttonSecondary} href={link} target="_blank" rel="noopener noreferrer">
                Open family pass
              </a>
              <a
                className={styles.buttonPrimary}
                href={`https://wa.me/?text=${encodeURIComponent(`पोषणपास · राशन पिकअप पास\n${new URL(link, window.location.origin).href}`)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Share on WhatsApp
              </a>
            </div>
          ) : (
            <button
              disabled={busy}
              className={styles.buttonPrimary}
              onClick={() =>
                save(async () => {
                  const result = await post<{ token: string }>(token, { ...base, action: 'PASS' });
                  setLink('/pass#' + result.token);
                })
              }
            >
              Prepare family pass
            </button>
          )}
          {link && <p className={styles.hint}>WhatsApp opens a draft. Send the private pass only to the family.</p>}
        </div>
      )}
      {role === 'OPERATOR' && row.status === 'APPROVED' && (
        <form
          className={ui.form}
          onSubmit={(e) => {
            e.preventDefault();
            void pickup();
          }}
        >
          {checked ? (
            <div>
              <strong>
                {checked} · {formatGrams(row.grainGrams)}
              </strong>
              <p>Wait for a new receipt before handing over grain.</p>
            </div>
          ) : (
            <label>
              Recovery code
              <input
                className={styles.input}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                required
                value={code}
                disabled={busy}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          {uncertain && (
            <p className={styles.warnBox}>
              Confirmation unknown. Do not hand over grain again. Retry confirmation or refresh to
              check the receipt.
            </p>
          )}
          <div className={styles.nav}>
            <button className={styles.buttonPrimary} disabled={busy}>
              {uncertain
                ? 'Retry confirmation'
                : checked
                  ? 'Confirm recovery handover'
                  : 'Check recovery code'}
            </button>
            {checked && !uncertain && (
              <button
                type="button"
                className={styles.buttonSecondary}
                disabled={busy}
                onClick={() => {
                  setCode('');
                  setChecked('');
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}
    </article>
  );
}
