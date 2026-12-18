import { useEffect, useState } from 'react';
import { apiFetch, getApiOrigin } from '../api/client.js';
import styles from '../pages/StaffShell.module.css';

interface FilePreviewResponse {
  file: { contentType: string };
  previewUrl: string;
}

/** Loads a short-lived link on demand, so each opening gets a fresh one. */
export function DocumentPreview({
  fileId,
  label,
  token,
  openAtStart = false,
}: {
  fileId: string;
  label: string;
  token: string;
  openAtStart?: boolean;
}) {
  const [preview, setPreview] = useState<{ url: string; contentType: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<FilePreviewResponse>(`/v1/files/${encodeURIComponent(fileId)}`, {
        token,
      });
      setPreview({
        url: res.previewUrl.startsWith('/') ? `${getApiOrigin()}${res.previewUrl}` : res.previewUrl,
        contentType: res.file.contentType,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open the document');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (openAtStart) void open();
    // Only on first render: callers key this component by file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <button
        type="button"
        className={styles.buttonSecondary}
        disabled={loading}
        aria-expanded={preview !== null}
        onClick={() => (preview ? setPreview(null) : void open())}
      >
        {loading ? 'Opening…' : `${preview ? 'Hide' : 'View'} ${label}`}
      </button>
      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}
      {preview && (
        <>
          {preview.contentType === 'application/pdf' ? (
            <iframe
              className={styles.documentFrame}
              src={preview.url}
              title={label}
              referrerPolicy="no-referrer"
            />
          ) : (
            <img
              className={styles.documentImage}
              src={preview.url}
              alt={label}
              referrerPolicy="no-referrer"
            />
          )}
          <a href={preview.url} target="_blank" rel="noreferrer">
            Open {label} in a new tab
          </a>
        </>
      )}
    </div>
  );
}
