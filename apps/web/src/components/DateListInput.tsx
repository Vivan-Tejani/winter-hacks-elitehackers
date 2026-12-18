import { useState } from 'react';
import { formatCalendarDate } from '../lib/ist.js';
import styles from '../pages/StaffShell.module.css';

export function DateListInput({
  id,
  label,
  dates,
  onChange,
}: {
  id: string;
  label: string;
  dates: string[];
  onChange: (dates: string[]) => void;
}) {
  const [picked, setPicked] = useState('');

  const addPicked = () => {
    if (!picked) return;
    onChange([...new Set([...dates, picked])].sort());
    setPicked('');
  };

  return (
    <div className={styles.formGroup}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.dateRow}>
        <input
          id={id}
          type="date"
          className={styles.input}
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
        />
        <button
          type="button"
          className={styles.buttonSecondary}
          disabled={!picked}
          onClick={addPicked}
        >
          Add date
        </button>
      </div>
      {dates.length === 0 ? (
        <p className={styles.muted}>No dates added yet.</p>
      ) : (
        <ul className={styles.dateList} aria-label={`${label}: added dates`}>
          {dates.map((date) => (
            <li key={date} className={styles.dateItem}>
              {formatCalendarDate(date)}
              <button
                type="button"
                className={styles.linkButton}
                aria-label={`Remove ${formatCalendarDate(date)}`}
                onClick={() => onChange(dates.filter((d) => d !== date))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
