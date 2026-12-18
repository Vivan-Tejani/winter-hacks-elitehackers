import type { FamilyPassStatus } from '@poshanpass/domain';
import type { FamilyPassCopy, SupportedLanguage } from '../i18n/copy.js';
import { formatGrams } from '../lib/format.js';
import styles from '../pages/FamilyPass.module.css';

const TONES: Record<FamilyPassStatus, string | undefined> = {
  OPEN: styles.open,
  UPCOMING: styles.upcoming,
  COLLECTED: styles.open,
  ENDED: styles.ended,
  CANCELLED: styles.ended,
  UNAVAILABLE: styles.ended,
};

/** The family-facing ticket, shared by the live pass and the landing page sample. */
export function PassTicket({
  copy,
  lang,
  status,
  grainGrams,
  code,
  place,
  instructions,
  hours,
  receiptId,
  showWinterNote = false,
}: {
  copy: FamilyPassCopy;
  lang: SupportedLanguage;
  status: FamilyPassStatus;
  grainGrams: number;
  code?: string | undefined;
  place: string;
  instructions: string;
  hours: string;
  receiptId?: string | undefined;
  showWinterNote?: boolean;
}) {
  return (
    <section className={styles.ticket} lang={lang} aria-label={copy.statusHeading}>
      <div className={styles.ticketTop}>
        <span className={`${styles.statusPill} ${TONES[status]}`} role="status">
          {copy.statusLabels[status]}
        </span>
        <p className={styles.term}>{copy.quantityLabel}</p>
        <p className={styles.quantity}>{formatGrams(grainGrams, lang)}</p>
      </div>
      <div className={styles.ticketBody}>
        {code && (
          <div className={styles.codeBlock}>
            <p className={styles.term}>{copy.codeLabel}</p>
            <p className={styles.codeValue}>{code}</p>
          </div>
        )}
        {receiptId && (
          <div className={styles.codeBlock}>
            <p className={styles.term}>{copy.receiptLabel}</p>
            <p className={styles.detailValue}>{receiptId}</p>
          </div>
        )}
        <div>
          <p className={styles.term}>{copy.hoursLabel}</p>
          <p className={styles.detailValue}>{hours}</p>
        </div>
        <div>
          <p className={styles.term}>{copy.locationLabel}</p>
          <p className={styles.detailValue}>{place}</p>
          <p>{instructions}</p>
        </div>
        {showWinterNote && <p className={styles.winterNote}>{copy.winterNote}</p>}
      </div>
    </section>
  );
}
