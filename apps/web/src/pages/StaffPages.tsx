import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Campaign, NoticeRecord, School, StaffAssignment, StudentBand } from '@poshanpass/domain';
import { ApiClientError, apiFetch, getApiOrigin } from '../api/client.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

interface MeResponse {
  staff: StaffAssignment;
  school: School | null;
}

interface CampaignsResponse {
  items: Campaign[];
}

export function StaffHomePage() {
  const { session } = useStaffAuth();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      setMe(null);
      setCampaigns([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        setError(null);
        const profile = await apiFetch<MeResponse>('/v1/me', { token: session.token });
        if (cancelled) return;
        setMe(profile);

        const list = await apiFetch<CampaignsResponse>(
          `/v1/schools/${encodeURIComponent(profile.staff.schoolId)}/campaigns`,
          { token: session.token },
        );
        if (!cancelled) {
          setCampaigns(list.items);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load workspace');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session]);

  return (
    <section aria-labelledby="staff-home-heading">
      <div className={styles.card}>
        <span className={styles.badge}>
          {session ? `Signed in: ${session.role}` : 'Unauthenticated Shell'}
        </span>
        <h1 id="staff-home-heading">Scoped campaigns</h1>
        <p className={styles.muted}>
          {me?.school
            ? `${me.school.displayName} · ${me.staff.displayRoleLabel}`
            : session
              ? `Active scope: ${session.displayLabel}.`
              : 'Sign in above to preview your role-scoped workspace.'}
        </p>

        {error && (
          <div className={styles.errorBox} role="status">
            {error} (Start local API server if testing live endpoints.)
          </div>
        )}

        <p className={styles.nav}>
          {(!session || session.role === 'COORDINATOR') && (
            <Link to="/staff/notices/new" className={styles.buttonPrimary}>
              Upload closure notice
            </Link>
          )}
          {session?.role === 'COORDINATOR' && (
            <Link to="/staff/campaigns/new" className={styles.buttonSecondary}>
              New campaign draft
            </Link>
          )}
          <Link to="/staff/campaigns/demo-campaign" className={styles.navLink}>
            Inspect demo campaign shell
          </Link>
        </p>
      </div>

      {campaigns.map((camp) => (
        <article key={camp.campaignId} className={styles.card}>
          <span className={styles.badge}>{camp.state}</span>
          <h2>{camp.campaignId}</h2>
          <p className={styles.muted}>
            Version {camp.version} · {camp.snapshot?.totalStudents ?? 0} students ·{' '}
            {camp.snapshot?.totalPlannedGrainGrams ?? 0} g planned
          </p>
          <Link
            to={
              session?.role === 'OPERATOR'
                ? `/staff/campaigns/${encodeURIComponent(camp.campaignId)}/pickup`
                : `/staff/campaigns/${encodeURIComponent(camp.campaignId)}`
            }
          >
            {session?.role === 'OPERATOR' ? 'Open pickup station' : 'Open campaign'}
          </Link>
        </article>
      ))}
    </section>
  );
}

interface NoticeWithSuggestions extends NoticeRecord {
  suggestions?: {
    script: string;
    requiresManualEntry: boolean;
    manualReason?: string;
    issuer?: { value: string; excerpt: string; verified: false };
    orderReference?: { value: string; excerpt: string; verified: false };
    suggestedDates: string[];
    coveredBands: { value: StudentBand[]; excerpt: string; verified: false };
  };
}

export function StaffNoticeNewPage() {
  const { session } = useStaffAuth();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [notice, setNotice] = useState<NoticeWithSuggestions | null>(null);
  const [issuer, setIssuer] = useState('');
  const [orderReference, setOrderReference] = useState('');
  const [datesCsv, setDatesCsv] = useState('2026-01-19, 2026-01-20, 2026-01-21');
  const [bands, setBands] = useState<StudentBand[]>(['PRIMARY', 'UPPER_PRIMARY']);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleBand = (band: StudentBand) => {
    setBands((prev) => (prev.includes(band) ? prev.filter((b) => b !== band) : [...prev, band]));
  };

  const handleUploadAndStartOcr = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || !selectedFile) return;

    setSubmitting(true);
    setError(null);
    setStatusMessage('Requesting upload target…');

    try {
      const contentType =
        selectedFile.type === 'image/jpeg' || selectedFile.type === 'image/png'
          ? selectedFile.type
          : 'application/pdf';

      const created = await apiFetch<{
        file: { fileId: string };
        upload: { uploadUrl: string; fields: Record<string, string> };
      }>(
        '/v1/files',
        {
          method: 'POST',
          token: session.token,
          body: { purpose: 'CLOSURE_NOTICE', contentType },
        },
      );

      setStatusMessage('Uploading document…');
      const isLocalUpload = created.upload.uploadUrl.startsWith('/');
      let uploadRes: Response;
      if (isLocalUpload) {
        uploadRes = await fetch(`${getApiOrigin()}${created.upload.uploadUrl}`, {
          method: 'PUT',
          body: selectedFile,
        });
      } else {
        const formData = new FormData();
        for (const [key, value] of Object.entries(created.upload.fields)) {
          formData.append(key, value);
        }
        formData.append('file', selectedFile);
        uploadRes = await fetch(created.upload.uploadUrl, {
          method: 'POST',
          body: formData,
        });
      }
      if (!uploadRes.ok) {
        throw new Error(`Upload failed (${uploadRes.status})`);
      }

      setStatusMessage('Validating file and pinning immutable version…');
      await apiFetch(`/v1/files/${encodeURIComponent(created.file.fileId)}/complete`, {
        method: 'POST',
        token: session.token,
      });

      setStatusMessage('Starting OCR extraction…');
      const started = await apiFetch<{ notice: NoticeWithSuggestions }>('/v1/notices', {
        method: 'POST',
        token: session.token,
        body: { fileId: created.file.fileId },
      });

      setNotice(started.notice);
      if (started.notice.suggestions?.issuer?.value) {
        setIssuer(started.notice.suggestions.issuer.value);
      }
      if (started.notice.suggestions?.orderReference?.value) {
        setOrderReference(started.notice.suggestions.orderReference.value);
      }
      if (started.notice.suggestions?.suggestedDates.length) {
        setDatesCsv(started.notice.suggestions.suggestedDates.join(', '));
      }
      if (started.notice.suggestions?.coveredBands.value.length) {
        setBands(started.notice.suggestions.coveredBands.value);
      }
      setStatusMessage(`Notice status: ${started.notice.status}`);
    } catch (err) {
      setError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Upload failed');
      setStatusMessage(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmNotice = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || !notice) return;

    setSubmitting(true);
    setError(null);
    try {
      const confirmedDates = datesCsv
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);

      const res = await apiFetch<{ notice: NoticeWithSuggestions }>(
        `/v1/notices/${encodeURIComponent(notice.noticeId)}`,
        {
          method: 'PATCH',
          token: session.token,
          body: {
            issuer,
            orderReference,
            confirmedDates,
            coveredBands: bands,
            confirm: true,
          },
        },
      );
      setNotice(res.notice);
      setStatusMessage('Closure notice confirmed. You may now draft a campaign.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm notice');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-labelledby="notice-new-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Coordinator Screen</span>
        <h1 id="notice-new-heading">Upload closure notice</h1>
        {session && session.role !== 'COORDINATOR' ? (
          <p className={styles.muted} role="alert">
            Access restricted: only a school coordinator can upload and verify closure notices.
          </p>
        ) : (
          <form onSubmit={handleUploadAndStartOcr}>
            <div className={styles.formGroup}>
              <label htmlFor="notice-file" className={styles.label}>
                Closure notice (PDF, JPEG, or PNG — max 10 MB, 10 pages)
              </label>
              <input
                id="notice-file"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <button
              type="submit"
              className={styles.buttonPrimary}
              disabled={!session || !selectedFile || submitting}
            >
              Upload and extract fields
            </button>
          </form>
        )}

        <div aria-live="polite" className={styles.muted}>
          {statusMessage}
        </div>
        {error && (
          <div className={styles.errorBox} role="alert">
            {error}
          </div>
        )}
      </div>

      {notice && (
        <div className={styles.splitGrid}>
          <div className={`${styles.card} ${styles.sourceNoticePanel}`}>
            <span className={styles.badgeWarn}>Source & OCR Suggestions (Unverified)</span>
            <h2>Extracted evidence</h2>
            <p className={styles.muted}>
              Notice ID: {notice.noticeId} · Status: {notice.status}
            </p>
            {notice.suggestions ? (
              <>
                <p>
                  <strong>Script:</strong> {notice.suggestions.script}
                </p>
                {notice.suggestions.manualReason && (
                  <p className={styles.errorBox}>{notice.suggestions.manualReason}</p>
                )}
                {notice.suggestions.issuer && (
                  <p>
                    <strong>Issuer excerpt:</strong> {notice.suggestions.issuer.excerpt}
                  </p>
                )}
                {notice.suggestions.orderReference && (
                  <p>
                    <strong>Reference excerpt:</strong> {notice.suggestions.orderReference.excerpt}
                  </p>
                )}
                {notice.suggestions.coveredBands.excerpt && (
                  <p>
                    <strong>Classes excerpt:</strong> {notice.suggestions.coveredBands.excerpt}
                  </p>
                )}
              </>
            ) : (
              <p className={styles.muted}>Enter fields manually alongside your uploaded source.</p>
            )}
          </div>

          <form className={styles.card} onSubmit={handleConfirmNotice}>
            <span className={styles.badge}>Human Verification</span>
            <h2>Confirm closure details</h2>

            <div className={styles.formGroup}>
              <label htmlFor="notice-issuer" className={styles.label}>
                Issuer
              </label>
              <input
                id="notice-issuer"
                className={styles.input}
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
                required
              />
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="notice-ref" className={styles.label}>
                Order reference
              </label>
              <input
                id="notice-ref"
                className={styles.input}
                value={orderReference}
                onChange={(e) => setOrderReference(e.target.value)}
                required
              />
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="notice-dates" className={styles.label}>
                Explicit closure dates (ISO YYYY-MM-DD, comma-separated)
              </label>
              <input
                id="notice-dates"
                className={styles.input}
                value={datesCsv}
                onChange={(e) => setDatesCsv(e.target.value)}
                required
              />
            </div>

            <fieldset className={styles.formGroup}>
              <legend className={styles.label}>Covered student bands</legend>
              <div className={styles.checkboxRow}>
                {(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'] as const).map((band) => (
                  <label key={band} className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={bands.includes(band)}
                      onChange={() => toggleBand(band)}
                    />
                    {band}
                  </label>
                ))}
              </div>
            </fieldset>

            <button type="submit" className={styles.buttonPrimary} disabled={submitting}>
              Confirm verified notice
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
