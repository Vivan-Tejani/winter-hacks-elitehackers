import type { StudentBand } from '@poshanpass/domain';
import { BAND_LABELS } from '../lib/format.js';
import styles from '../pages/StaffShell.module.css';

// Importing the domain package's runtime list would bundle its validation library too.
const BANDS = Object.keys(BAND_LABELS) as StudentBand[];

export function BandPicker({
  legend,
  bands,
  onToggle,
}: {
  legend: string;
  bands: StudentBand[];
  onToggle: (band: StudentBand) => void;
}) {
  return (
    <fieldset className={styles.formGroup}>
      <legend className={styles.label}>{legend}</legend>
      <div className={styles.checkboxRow}>
        {BANDS.map((band) => (
          <label key={band} className={styles.checkboxLabel}>
            <input type="checkbox" checked={bands.includes(band)} onChange={() => onToggle(band)} />
            {BAND_LABELS[band]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
