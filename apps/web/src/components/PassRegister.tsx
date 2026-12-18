import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { Campaign } from '@poshanpass/domain';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { formatClass, formatGrams } from '../lib/format.js';
import styles from '../pages/StaffShell.module.css';

export interface DeliveryPreviewItem {
  studentRef: string;
  grade: string;
  grainGrams: number;
  state: string;
  passPath: string;
  groupedCode: string;
  hindiMessage: string;
}

const FIRST_ROWS = 10;

/** No phone number is stored, so WhatsApp opens with the message ready and the sender picks who gets it. */
function whatsAppUrl(item: DeliveryPreviewItem): string {
  const text = `${item.hindiMessage}\n\n${window.location.origin}${item.passPath}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function PassRegister({
  campaign,
  passes,
}: {
  campaign: Campaign;
  passes: DeliveryPreviewItem[];
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'ALL' | 'WAITING' | 'COLLECTED'>('ALL');
  const [showAll, setShowAll] = useState(false);

  const needle = query.replace(/\s+/g, '').toLowerCase();
  const matches = passes.filter((pass) => {
    const collected = pass.state === 'COLLECTED';
    if (status !== 'ALL' && collected !== (status === 'COLLECTED')) return false;
    return (
      pass.studentRef.toLowerCase().includes(needle) ||
      pass.groupedCode.replace(/\s+/g, '').includes(needle)
    );
  });
  const rows = showAll ? matches : matches.slice(0, FIRST_ROWS);
  const waiting = passes.filter((pass) => pass.state !== 'COLLECTED');

  return (
    <section className={`${styles.card} ${styles.stack}`} aria-labelledby="passes-heading">
      <div className={styles.pageHead}>
        <div>
          <h2 id="passes-heading">Family passes ({passes.length})</h2>
          <p className={styles.muted}>
            Send each pass on WhatsApp, or print slips for families without a phone.
          </p>
        </div>
        <button
          type="button"
          className={styles.buttonSecondary}
          disabled={waiting.length === 0}
          onClick={() => window.print()}
        >
          Print {waiting.length} slips
        </button>
      </div>

      <div className={styles.filterRow}>
        <div>
          <label htmlFor="pass-search" className={styles.label}>
            Find a student or code
          </label>
          <input
            id="pass-search"
            type="search"
            className={styles.input}
            placeholder="For example, VI-03"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="pass-status" className={styles.label}>
            Show
          </label>
          <select
            id="pass-status"
            className={styles.input}
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="ALL">All passes</option>
            <option value="WAITING">Not collected</option>
            <option value="COLLECTED">Collected</option>
          </select>
        </div>
      </div>

      {matches.length === 0 ? (
        <p className={styles.muted}>No passes match.</p>
      ) : (
        <ul className={styles.register} aria-label="Passes">
          {rows.map((pass) => (
            <li key={pass.studentRef}>
              <div>
                <strong>{pass.studentRef}</strong>
                <span className={styles.hint}>{formatClass(pass.grade)}</span>
              </div>
              <code>{pass.groupedCode}</code>
              <span>{formatGrams(pass.grainGrams)}</span>
              <span>
                <span
                  className={`${styles.pill} ${pass.state === 'COLLECTED' ? styles.toneOk : styles.toneNeutral}`}
                >
                  {pass.state === 'COLLECTED' ? 'Collected' : 'Not collected'}
                </span>
              </span>
              <span className={styles.registerActions}>
                {pass.state !== 'COLLECTED' && (
                  <a href={whatsAppUrl(pass)} target="_blank" rel="noopener noreferrer">
                    WhatsApp<span className="sr-only"> the pass for {pass.studentRef}</span>
                  </a>
                )}
                <Link to={pass.passPath} target="_blank">
                  Open<span className="sr-only"> the pass for {pass.studentRef} in a new tab</span>
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      {matches.length > FIRST_ROWS && (
        <div>
          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? 'Show fewer' : `Show all ${matches.length}`}
          </button>
        </div>
      )}

      {/* Outside the app root, so printing shows only the slips. */}
      {createPortal(
        <div className="print-slips" aria-hidden="true">
          {waiting.map((pass) => (
            <div key={pass.studentRef} className="print-slip">
              <p>
                <b>{pass.studentRef}</b> {formatClass(pass.grade)}
              </p>
              <p lang="hi">
                राशन पिकअप पास: <b>{formatGrams(pass.grainGrams, 'hi')}</b>
              </p>
              <p className="print-code">{pass.groupedCode}</p>
              <p lang="hi">
                {formatPickupWindow(campaign.pickupWindow, 'hi')}
                <br />
                {campaign.pickupSite.labelHi ?? campaign.pickupSite.label}
              </p>
              <p>
                {formatPickupWindow(campaign.pickupWindow, 'en')}
                <br />
                {campaign.pickupSite.label}
              </p>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </section>
  );
}
