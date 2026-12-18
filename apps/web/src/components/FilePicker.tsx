import { useState } from 'react';
import { loadSampleDocument, type DocumentPurpose } from '../lib/uploadDocument.js';
import styles from '../pages/StaffShell.module.css';

export function FilePicker({
  id,
  label,
  purpose,
  file,
  onChange,
  onSample,
}: {
  id: string;
  label: string;
  purpose: DocumentPurpose;
  file: File | null;
  onChange: (file: File | null) => void;
  onSample?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);

  const pickSample = async () => {
    try {
      setError(null);
      onChange(await loadSampleDocument(purpose));
      onSample?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The sample document could not be loaded.');
    }
  };

  return (
    <div className={styles.formGroup}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={`${styles.dropzone} ${file ? styles.dropzoneFilled : ''}`}>
        <strong>{file ? file.name : 'Choose a file or drop it here'}</strong>
        <span className={styles.muted}>
          {file ? 'Choose or drop another to replace it' : 'PDF, JPEG or PNG, up to 10 MB and 10 pages'}
        </span>
        <input
          id={id}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        />
      </div>
      <p className={styles.hint}>
        No document handy?{' '}
        <button type="button" className={styles.linkButton} onClick={pickSample}>
          Use the sample {purpose === 'CLOSURE_NOTICE' ? 'notice' : purpose === 'RECOVERY_ORDER' ? 'recovery order' : 'order'}
        </button>
      </p>
      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
