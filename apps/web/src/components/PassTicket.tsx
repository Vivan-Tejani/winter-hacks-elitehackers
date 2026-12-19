import type { FamilyPassStatus } from '@poshanpass/domain';
import type { ReactNode } from 'react';
import type { FamilyPassCopy, SupportedLanguage } from '../i18n/copy.js';
import { formatGrams } from '../lib/format.js';
import { Icon } from './Icon.js';
import harvest from '../assets/harvest.svg';
import styles from '../pages/FamilyPass.module.css';

function formatCode(code: string): string {
  if (code.length !== 10) return '---- ---- --';
  return `${code.slice(0, 4)} ${code.slice(4, 7)} ${code.slice(7, 10)}`;
}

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
  collectedAt,
  closedMessage,
  children,
  showWinterNote = false,
  compact = false,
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
  collectedAt?: string | undefined;
  closedMessage?: string | undefined;
  children?: ReactNode;
  showWinterNote?: boolean;
  compact?: boolean;
}) {
  const [amount, unit] = formatGrams(grainGrams, lang).split(' ');
  const waiting = status === 'OPEN' || status === 'UPCOMING';
  return (
    <section
      className={compact ? styles.compact : styles.ticket}
      lang={lang}
      aria-label={copy.statusHeading}
    >
      <div className={styles.ticketTop}>
        <span className={`${styles.statusPill} ${TONES[status]}`} role="status">
          {(status === 'OPEN' || status === 'COLLECTED') && <Icon name="check" />}
          {copy.statusLabels[status]}
        </span>
        <img alt="" className={styles.harvest} src={harvest} />
        <p className={styles.term}>{copy.quantityLabel}</p>
        <p className={styles.quantity}>
          {amount} <span>{unit}</span>
        </p>
      </div>
      <div className={styles.ticketBody}>
        {waiting && code && (
          <div className={styles.codeBlock}>
            <p className={styles.term}>{copy.codeLabel}</p>
            <p className={styles.codeValue}>{formatCode(code)}</p>
          </div>
        )}
        {receiptId && (
          <div className={styles.codeBlock}>
            <p className={styles.term}>{copy.receiptLabel}</p>
            <p className={styles.detailValue}>{receiptId}</p>
            {collectedAt && <p>{collectedAt}</p>}
          </div>
        )}
        {!waiting && closedMessage && <p>{closedMessage}</p>}
        {children}
        {waiting && (
          <>
            <div className={styles.detail}>
              <Icon name="clock" />
              <p className={styles.term}>{copy.hoursLabel}</p>
              <p className={styles.detailValue}>{hours}</p>
            </div>
            <div className={styles.detail}>
              <Icon name="pin" />
              <p className={styles.term}>{copy.locationLabel}</p>
              <p className={styles.detailValue}>{place}</p>
              <p>{instructions}</p>
            </div>
          </>
        )}
        {showWinterNote && <p className={styles.winterNote}>{copy.winterNote}</p>}
      </div>
    </section>
  );
}
