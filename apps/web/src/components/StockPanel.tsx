import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiClientError, apiFetch } from '../api/client.js';
import { formatGrams } from '../lib/format.js';
import styles from '../pages/StaffShell.module.css';

interface Balance {
  availableGrams: number;
  reservedGrams: number;
  distributedGrams: number;
}

export function StockPanel({ token, siteId, canRecord, requiredGrams, refresh, children }: {
  token: string;
  siteId: string;
  canRecord: boolean;
  requiredGrams?: number;
  refresh?: number;
  children?: ReactNode;
}) {
  const [balance, setBalance] = useState<Balance | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [grams, setGrams] = useState('');
  const [reference, setReference] = useState('');
  const request = useRef<{ requestId: string; grams: number; reference: string } | null>(null);

  useEffect(() => {
    let active = true;
    void apiFetch<{ balance: Balance }>(`/v1/stock?siteId=${encodeURIComponent(siteId)}`, { token })
      .then(result => { if (active) setBalance(result.balance); })
      .catch(() => { if (active) setError('Stock totals could not be loaded.'); });
    return () => { active = false; };
  }, [token, siteId, refresh]);

  const shortfall = balance && requiredGrams !== undefined
    ? Math.max(0, requiredGrams - balance.availableGrams)
    : null;

  return (
    <section className={`${styles.card} ${styles.cardStack}`} aria-label="Foodgrain stock">
      <h2>Foodgrain stock</h2>
      {balance && (
        <dl className={styles.stockMetrics}>
          {requiredGrams !== undefined && <div><dt>Required</dt><dd>{formatGrams(requiredGrams)}</dd></div>}
          <div><dt>Available</dt><dd>{formatGrams(balance.availableGrams)}</dd></div>
          {shortfall === null ? <>
            <div><dt>Reserved</dt><dd>{formatGrams(balance.reservedGrams)}</dd></div>
            <div><dt>Handed out</dt><dd>{formatGrams(balance.distributedGrams)}</dd></div>
          </> : (
            <div className={shortfall > 0 ? styles.warnBox : styles.successBox}>
              <dt>{shortfall > 0 ? 'Shortfall' : 'Stock status'}</dt>
              <dd>{shortfall > 0 ? formatGrams(shortfall) : 'Ready'}</dd>
            </div>
          )}
        </dl>
      )}
      {((canRecord && !adding) || children) && (
        <div className={styles.nav}>
          {canRecord && !adding && (
            <button type="button" className={styles.buttonSecondary} onClick={() => setAdding(true)}>
              Record verified delivery
            </button>
          )}
          {children}
        </div>
      )}
      {canRecord && adding && (
        <form className={styles.stack} onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setError('');
          setMessage('');
          request.current ??= { requestId: crypto.randomUUID(), grams: Number(grams), reference: reference.trim() };
          try {
            const result = await apiFetch<{ balance: Balance }>('/v1/stock', {
              method: 'POST', token, body: { siteId, ...request.current },
            });
            setBalance(result.balance);
            setAdding(false);
            setGrams('');
            setReference('');
            setMessage('Verified delivery recorded.');
            request.current = null;
          } catch (err) {
            if (err instanceof ApiClientError && err.statusCode >= 400 && err.statusCode < 500) request.current = null;
            setError(err instanceof Error ? err.message : 'Delivery could not be confirmed. Retry.');
          } finally {
            setBusy(false);
          }
        }}>
          <p>Record grain that has arrived at this site. Use the delivery note as the reference.</p>
          <label>Grain received (grams)
            <input type="number" min={1} max={10000000} step={1} required value={grams}
              disabled={busy || !!request.current} onChange={event => setGrams(event.target.value)} />
          </label>
          <label>Delivery reference
            <input required minLength={3} maxLength={100} value={reference}
              disabled={busy || !!request.current} onChange={event => setReference(event.target.value)} />
          </label>
          <div className={styles.nav}>
            <button type="submit" className={styles.buttonPrimary} disabled={busy}>Save delivery</button>
            {!request.current && <button type="button" className={styles.buttonSecondary} onClick={() => setAdding(false)}>Cancel</button>}
          </div>
        </form>
      )}
      {error && <p role="alert" className={styles.errorBox}>{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
