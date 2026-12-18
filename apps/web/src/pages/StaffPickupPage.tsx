import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import type { Campaign } from '@poshanpass/domain';
import { ApiClientError, apiFetch } from '../api/client.js';
import { formatClass, formatGrams } from '../lib/format.js';
import { formatIst } from '../lib/ist.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

interface LookupResult {
  status: string;
  studentRef: string;
  grade: string;
  band: string;
  grainGrams: number;
  materialCostPaise: number | null;
  canRedeem: boolean;
  receipt?: {
    receiptId: string;
    collectedAt: string;
    grainGrams: number;
  };
}

interface PendingRedeem {
  campaignId: string;
  code: string;
  idempotencyKey: string;
}

const PENDING_REDEEM_KEY = 'poshanpass.pickup.pending';

function loadPendingRedeem(campaignId: string): PendingRedeem | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_REDEEM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingRedeem>;
    if (
      parsed.campaignId === campaignId &&
      typeof parsed.code === 'string' &&
      typeof parsed.idempotencyKey === 'string'
    ) {
      return parsed as PendingRedeem;
    }
    return null;
  } catch {
    return null;
  }
}

export function StaffPickupPage() {
  const { id = '' } = useParams();
  usePageTitle('Pickup station');
  const { session } = useStaffAuth();
  const codeRef = useRef<HTMLInputElement>(null);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [receipt, setReceipt] = useState<LookupResult['receipt'] | null>(null);
  const [pending, setPending] = useState<PendingRedeem | null>(() => loadPendingRedeem(id));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [justConfirmed, setJustConfirmed] = useState(false);

  useEffect(() => {
    if (session?.role !== 'OPERATOR') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<{ campaign: Campaign }>(
          `/v1/campaigns/${encodeURIComponent(id)}`,
          { token: session.token },
        );
        if (!cancelled) setCampaign(res.campaign);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'This campaign could not be opened.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, id, receipt]);

  // After "Next family", the code box comes back ready to type in.
  const focusCode = useRef(false);
  useEffect(() => {
    if (focusCode.current && !receipt) {
      focusCode.current = false;
      codeRef.current?.focus();
    }
  }, [receipt]);

  const startNext = () => {
    focusCode.current = true;
    setCodeInput('');
    setLookup(null);
    setReceipt(null);
    setError(null);
  };

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError(null);
    setReceipt(null);
    try {
      const res = await apiFetch<LookupResult>(
        `/v1/campaigns/${encodeURIComponent(id)}/pickup/lookup`,
        {
          method: 'POST',
          token: session.token,
          body: { code: codeInput },
        },
      );
      setLookup(res);
      if (res.receipt) {
        setJustConfirmed(false);
        setReceipt(res.receipt);
      }
    } catch (err) {
      setLookup(null);
      setError(err instanceof Error ? err.message : 'Code lookup failed');
    } finally {
      setSubmitting(false);
    }
  };

  const executeRedeem = async (op: PendingRedeem) => {
    if (!session) return;
    setSubmitting(true);
    setError(null);
    window.sessionStorage.setItem(PENDING_REDEEM_KEY, JSON.stringify(op));
    setPending(op);

    try {
      const res = await apiFetch<{
        receipt: NonNullable<LookupResult['receipt']>;
        idempotentReplay: boolean;
      }>(`/v1/campaigns/${encodeURIComponent(op.campaignId)}/pickup/redeem`, {
        method: 'POST',
        token: session.token,
        headers: { 'Idempotency-Key': op.idempotencyKey },
        body: { code: op.code },
      });

      window.sessionStorage.removeItem(PENDING_REDEEM_KEY);
      setPending(null);
      setJustConfirmed(true);
      setReceipt(res.receipt);
      if (lookup) {
        setLookup({ ...lookup, status: 'COLLECTED', canRedeem: false, receipt: res.receipt });
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode >= 400 && err.statusCode < 500) {
        window.sessionStorage.removeItem(PENDING_REDEEM_KEY);
        setPending(null);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? `${err.message} If connectivity dropped, retry the same pending confirmation.`
            : 'Confirmation failed; retry pending confirmation.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async () => {
    const idempotencyKey = window.crypto.randomUUID();
    await executeRedeem({
      campaignId: id,
      code: codeInput,
      idempotencyKey,
    });
  };

  if (session && session.role !== 'OPERATOR') {
    return (
      <p className={styles.warnBox} role="alert">
        Only an operator at this pickup place can check codes. Sign in as an operator to continue.
      </p>
    );
  }

  return (
    <section
      className={`${styles.station} ${styles.stack}`}
      aria-labelledby="pickup-station-heading"
    >
      <div>
        <h1 id="pickup-station-heading">Pickup station</h1>
        {campaign && (
          <p className={styles.muted}>
            {campaign.pickupSite.label}, open until {formatIst(campaign.pickupWindow.endsAt)}
          </p>
        )}
      </div>

      {campaign && (
        <div>
          <p className={styles.tally}>
            <span data-testid="pickup-tally">
              {campaign.collectedCount} of {campaign.issuedCount} families served
            </span>
            <span>
              {formatGrams(
                (campaign.snapshot?.totalPlannedGrainGrams ?? 0) - campaign.collectedGrainGrams,
              )}{' '}
              left
            </span>
          </p>
          <div className={`${styles.bar} ${styles.barOnPage}`} aria-hidden="true">
            <span
              style={{
                width: `${(100 * campaign.collectedCount) / Math.max(1, campaign.issuedCount)}%`,
              }}
            />
          </div>
        </div>
      )}

      {!receipt && (
        <form className={styles.card} onSubmit={handleLookup}>
          <div className={styles.formGroup}>
            <label htmlFor="pickup-code-input" className={styles.label}>
              Code from the family’s pass
            </label>
            <input
              id="pickup-code-input"
              ref={codeRef}
              className={`${styles.input} ${styles.codeInput}`}
              inputMode="numeric"
              autoComplete="off"
              placeholder="0000 000 000"
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value);
                setLookup(null);
              }}
              required
            />
          </div>
          <button
            type="submit"
            className={`${lookup ? styles.buttonSecondary : styles.buttonPrimary} ${styles.wide}`}
            disabled={!session || submitting}
          >
            Check code
          </button>
        </form>
      )}

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}

      {pending && !receipt && !submitting && (
        <div className={`${styles.warnBox} ${styles.cardStack}`} role="status">
          <p>
            The last handover is not confirmed yet. Retry before helping the next family. It cannot be
            counted twice.
          </p>
          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={() => executeRedeem(pending)}
          >
            Retry confirmation
          </button>
        </div>
      )}

      <div aria-live="polite">
        {receipt && (
          <div
            className={`${styles.card} ${styles.cardStack} ${styles.handover} ${justConfirmed ? styles.receipt : ''}`}
          >
            <h2>{justConfirmed ? 'Handover confirmed' : 'Already collected'}</h2>
            <p className={styles.quantity}>{formatGrams(receipt.grainGrams)}</p>
            <p>
              Receipt {receipt.receiptId}
              <br />
              {formatIst(receipt.collectedAt)}
            </p>
            {!justConfirmed && (
              <p className={styles.errorBox}>Do not hand over food again for this code.</p>
            )}
            <button type="button" className={styles.buttonPrimary} onClick={startNext}>
              Next family
            </button>
          </div>
        )}

        {lookup && !receipt && (
          <div className={`${styles.card} ${styles.cardStack} ${styles.handover}`}>
            <p className={styles.muted}>{lookup.canRedeem ? 'Hand over' : 'Approved amount'}</p>
            <p className={styles.quantity}>{formatGrams(lookup.grainGrams)}</p>
            <p>
              {lookup.studentRef}, {formatClass(lookup.grade)}
            </p>
            {lookup.canRedeem ? (
              <button
                type="button"
                className={`${styles.buttonPrimary} ${styles.wide}`}
                disabled={submitting}
                onClick={handleConfirm}
              >
                Confirm pickup ({formatGrams(lookup.grainGrams)})
              </button>
            ) : (
              <p className={styles.warnBox}>
                {lookup.status === 'UPCOMING'
                  ? 'Pickup has not opened yet. Do not hand over food.'
                  : 'This pass can no longer be used. Do not hand over food.'}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
