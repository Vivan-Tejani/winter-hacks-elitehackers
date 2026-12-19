import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon.js';
import { Link } from 'react-router-dom';
import type {
  Campaign,
  ClosureCause,
  NoticeRecord,
  School,
  StaffAssignment,
  StudentBand,
} from '@poshanpass/domain';
import { apiFetch } from '../api/client.js';
import { BandPicker } from '../components/BandPicker.js';
import { CampaignSteps, StatePill } from '../components/CampaignStatus.js';
import { FilePicker } from '../components/FilePicker.js';
import { StaffTasks } from './NotificationsPage.js';
import { MissedPickupSummary } from '../components/MissedPickupSummary.js';
import { campaignTitle, formatGrams, nextStep } from '../lib/format.js';
import { formatIst } from '../lib/ist.js';
import { uploadDocument } from '../lib/uploadDocument.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { DateListInput } from '../components/DateListInput.js';
import { DocumentPreview } from '../components/DocumentPreview.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

interface MeResponse {
  staff: StaffAssignment;
  school: School | null;
}

interface CampaignsResponse {
  items: Campaign[];
  nextCursor?: string | null;
}

const FINISHED = new Set(['CLOSED', 'CANCELLED']);

export function StaffHomePage() {
  usePageTitle('Campaigns');
  const { session } = useStaffAuth();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [hasMoreCampaigns, setHasMoreCampaigns] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!session) {
      setMe(null);
      setCampaigns(null);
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
          setHasMoreCampaigns(Boolean(list.nextCursor));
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
  }, [session, loadAttempt]);

  const active = campaigns?.filter((c) => !FINISHED.has(c.state)) ?? [];
  const past = campaigns?.filter((c) => FINISHED.has(c.state)) ?? [];

  return (
    <section className={styles.stack} aria-labelledby="staff-home-heading">
      <div className={styles.pageHead}>
        <div>
          <h1 id="staff-home-heading">Campaigns</h1>
          <p className={styles.muted}>{me?.school?.displayName ?? (error ? 'School details unavailable' : 'Loading your school…')}</p>
        </div>
        {session?.role === 'COORDINATOR' && (
          <div className={styles.nav}>
            <Link to="/staff/campaigns/new" className={styles.buttonSecondary}>
              Plan a campaign
            </Link>
            <Link to="/staff/notices/new" className={styles.buttonPrimary}>
              Upload closure notice
            </Link>
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          <p>{error}</p>
          <button type="button" className={styles.buttonSecondary} onClick={() => setLoadAttempt(attempt => attempt + 1)}>
            Retry
          </button>
        </div>
      )}

      {campaigns === null && !error && <p className={styles.muted}>Loading campaigns…</p>}

      {campaigns?.length === 0 && (
        <div className={`${styles.card} ${styles.empty}`}>
          <h2>{session?.role === 'OPERATOR' ? 'No pickups are open for regular distribution' : 'No campaigns yet'}</h2>
          <p className={styles.muted}>
            {session?.role === 'COORDINATOR'
              ? 'School closed for the cold? Upload the closure notice to begin.'
              : session?.role === 'OPERATOR'
                ? 'Published passes appear here. Check recovery pickups separately below.'
                : 'A campaign appears here once the school coordinator creates it.'}
          </p>
        </div>
      )}

      {session?.role !== 'OPERATOR' && past.length > 0 && active.length === 0 && !hasMoreCampaigns && (
        <p className={styles.muted}>No active campaigns.</p>
      )}

      {active.map((camp) => {
        const isOperator = session?.role === 'OPERATOR';
        return (
          <article key={camp.campaignId} className={`${styles.card} ${styles.stack}`}>
            <div className={styles.campaignRow}>
              <div>
                <StatePill state={camp.state} />
                <h2>{campaignTitle(camp)}</h2>
                <p className={styles.muted}>
                  {camp.snapshot?.totalStudents ?? 0} students,{' '}
                  {formatGrams(camp.snapshot?.totalPlannedGrainGrams ?? 0)} of foodgrain. Pickup{' '}
                  {formatIst(camp.pickupWindow.startsAt)}.
                </p>
                {session && <p>{nextStep(camp, session.role, Date.now())}</p>}
              </div>
              <Link
                className={styles.buttonSecondary}
                to={`/staff/campaigns/${encodeURIComponent(camp.campaignId)}${isOperator ? '/pickup' : ''}`}
              >
                {isOperator ? 'Open pickup station' : 'Open campaign'}
              </Link>
            </div>
            <CampaignSteps state={camp.state} />
          </article>
        );
      })}

      {campaigns?.some((c) => c.issuedCount > 0) && session?.role !== 'OPERATOR' && (
        <section className={styles.totals} aria-label="Totals so far">
          {hasMoreCampaigns && (
            <p className={styles.muted}>Totals for the {campaigns.length} campaigns shown here.</p>
          )}
          <dl className={styles.facts}>
            <div>
              <dt>
                <Icon name="grain" />
                Foodgrain handed over
              </dt>
              <dd className={styles.big}>
                {formatGrams(campaigns.reduce((sum, c) => sum + c.collectedGrainGrams, 0))}
              </dd>
            </div>
            <div>
              <dt>
                <Icon name="ticket" />
                Passes collected
              </dt>
              <dd className={styles.big}>
                {campaigns.reduce((sum, c) => sum + c.collectedCount, 0)} of{' '}
                {campaigns.reduce((sum, c) => sum + c.issuedCount, 0)}
              </dd>
            </div>
            <div>
              <dt>
                <Icon name="calendar" />
                School days covered
              </dt>
              <dd className={styles.big}>
                {campaigns
                  .filter((c) => c.issuedCount > 0)
                  .reduce((sum, c) => sum + (c.snapshot?.approvedWorkingDates.length ?? 0), 0)}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {session && me && session.role !== 'OPERATOR' && me.staff.role === session.role && (
        <MissedPickupSummary session={session} schoolId={me.staff.schoolId} />
      )}

      {session && me && session.role === me.staff.role && <StaffTasks session={session} />}

      {past.length > 0 && (
        <section className={styles.card} aria-labelledby="past-heading">
          <h2 id="past-heading" className={styles.formGroup}>
            Past campaigns
          </h2>
          {past.map((camp) => (
            <article key={camp.campaignId} className={styles.pastRow}>
              <div>
                <h3>
                  <Link to={`/staff/campaigns/${encodeURIComponent(camp.campaignId)}`}>
                    {campaignTitle(camp)}
                  </Link>
                </h3>
                <p className={styles.muted}>
                  {camp.collectedCount} of {camp.issuedCount} passes collected,{' '}
                  {formatGrams(camp.collectedGrainGrams)} handed over
                </p>
              </div>
              <StatePill state={camp.state} />
            </article>
          ))}
        </section>
      )}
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
    closureCause?: ClosureCause;
    coveredBands: { value: StudentBand[]; excerpt: string; verified: false };
  };
}

type NoticeField = 'issuer' | 'orderReference' | 'dates' | 'bands' | 'cause';

const OCR_PENDING_MESSAGE =
  'Reading the document… You can wait for suggestions or enter the details yourself.';
const OCR_POLL_FIRST_DELAY_MS = 2_000;
const OCR_POLL_MAX_DELAY_MS = 15_000;
const OCR_POLL_GIVE_UP_MS = 5 * 60_000;

function readyMessage(notice: NoticeWithSuggestions): string {
  if (notice.status === 'OCR_FAILED') {
    return 'The document could not be read. Enter the details yourself.';
  }
  return notice.suggestions?.requiresManualEntry
    ? 'The document could not be read fully. Enter the missing details yourself.'
    : 'Details found. Compare them with the document before you confirm.';
}

export function StaffNoticeNewPage() {
  usePageTitle('Upload closure notice');
  const { session } = useStaffAuth();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [notice, setNotice] = useState<NoticeWithSuggestions | null>(null);
  const [issuer, setIssuer] = useState('');
  const [orderReference, setOrderReference] = useState('');
  const [dates, setDates] = useState<string[]>([]);
  const [bands, setBands] = useState<StudentBand[]>(['PRIMARY', 'UPPER_PRIMARY']);
  const [cause, setCause] = useState<ClosureCause>('COLD_WAVE');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Fields the coordinator has changed; late OCR suggestions must not overwrite these.
  const editedFields = useRef(new Set<NoticeField>());

  const applySuggestions = ({ suggestions }: NoticeWithSuggestions) => {
    if (!suggestions) return;
    const edited = editedFields.current;
    if (suggestions.issuer?.value && !edited.has('issuer')) {
      setIssuer(suggestions.issuer.value);
    }
    if (suggestions.orderReference?.value && !edited.has('orderReference')) {
      setOrderReference(suggestions.orderReference.value);
    }
    if (suggestions.suggestedDates.length && !edited.has('dates')) {
      setDates(suggestions.suggestedDates);
    }
    if (suggestions.coveredBands.value.length && !edited.has('bands')) {
      setBands(suggestions.coveredBands.value);
    }
    if (!edited.has('cause')) {
      setCause(suggestions.closureCause ?? 'OTHER');
    }
  };

  const token = session?.token;
  const pendingNoticeId = notice?.status === 'PENDING_OCR' ? notice.noticeId : null;

  // Textract finishes in the background, so check the notice with backoff until it does.
  useEffect(() => {
    if (!token || !pendingNoticeId) return;
    let cancelled = false;
    let timer: number | undefined;
    let delay = OCR_POLL_FIRST_DELAY_MS;
    const giveUpAt = Date.now() + OCR_POLL_GIVE_UP_MS;

    const check = async () => {
      try {
        const res = await apiFetch<{ notice: NoticeWithSuggestions }>(
          `/v1/notices/${encodeURIComponent(pendingNoticeId)}`,
          { token },
        );
        if (cancelled) return;
        if (res.notice.status !== 'PENDING_OCR') {
          setNotice(res.notice);
          applySuggestions(res.notice);
          setStatusMessage(readyMessage(res.notice));
          return;
        }
      } catch {
        // A failed check is retried below; manual entry stays available.
        if (cancelled) return;
      }
      if (Date.now() >= giveUpAt) {
        setStatusMessage('Reading is taking too long. Enter the details yourself.');
        return;
      }
      delay = Math.min(delay * 1.5, OCR_POLL_MAX_DELAY_MS);
      timer = window.setTimeout(check, delay);
    };

    timer = window.setTimeout(check, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [token, pendingNoticeId]);

  const toggleBand = (band: StudentBand) => {
    editedFields.current.add('bands');
    setBands((prev) => (prev.includes(band) ? prev.filter((b) => b !== band) : [...prev, band]));
  };

  const handleUploadAndStartOcr = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || !selectedFile) return;

    editedFields.current.clear();
    setSubmitting(true);
    setError(null);
    setStatusMessage('Uploading and checking the file…');

    try {
      const fileId = await uploadDocument({
        file: selectedFile,
        purpose: 'CLOSURE_NOTICE',
        token: session.token,
      });

      setStatusMessage('Reading the document…');
      const started = await apiFetch<{ notice: NoticeWithSuggestions }>('/v1/notices', {
        method: 'POST',
        token: session.token,
        body: { fileId },
      });

      setNotice(started.notice);
      applySuggestions(started.notice);
      setStatusMessage(
        started.notice.status === 'PENDING_OCR'
          ? OCR_PENDING_MESSAGE
          : readyMessage(started.notice),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The upload failed. Try again.');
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
      const res = await apiFetch<{ notice: NoticeWithSuggestions }>(
        `/v1/notices/${encodeURIComponent(notice.noticeId)}`,
        {
          method: 'PATCH',
          token: session.token,
          body: {
            issuer,
            orderReference,
            confirmedDates: dates,
            coveredBands: bands,
            closureCause: cause,
            confirm: true,
          },
        },
      );
      setNotice(res.notice);
      setStatusMessage('Closure notice confirmed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm notice');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles.stack} aria-labelledby="notice-new-heading">
      <div>
        <h1 id="notice-new-heading">Upload closure notice</h1>
        <p className={styles.muted}>
          Add the official notice. PoshanPass reads English and Hindi and suggests the details. You
          check them.
        </p>
      </div>

      {session && session.role !== 'COORDINATOR' ? (
        <p className={styles.warnBox} role="alert">
          Only a school coordinator can upload closure notices.
        </p>
      ) : (
        <form className={styles.card} onSubmit={handleUploadAndStartOcr}>
          <FilePicker
            id="notice-file"
            label="Closure notice"
            purpose="CLOSURE_NOTICE"
            file={selectedFile}
            onChange={setSelectedFile}
          />
          <button
            type="submit"
            className={styles.buttonPrimary}
            disabled={!session || !selectedFile || submitting}
          >
            Upload and read
          </button>
        </form>
      )}

      <div aria-live="polite">
        {statusMessage && (
          <div className={notice?.status === 'CONFIRMED' ? styles.successBox : styles.warnBox}>
            {statusMessage}{' '}
            {notice?.status === 'CONFIRMED' && (
              <Link to="/staff/campaigns/new">Plan the campaign</Link>
            )}
          </div>
        )}
      </div>
      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div className={styles.splitGrid}>
          <section
            className={`${styles.card} ${styles.cardStack}`}
            aria-labelledby="evidence-heading"
          >
            <h2 id="evidence-heading">What the document says</h2>
            {session && (
              <div className={styles.wide}>
                <DocumentPreview
                  key={notice.fileId}
                  fileId={notice.fileId}
                  label="closure notice"
                  token={session.token}
                  openAtStart
                />
              </div>
            )}
            {notice.suggestions ? (
              <>
                {notice.suggestions.manualReason && (
                  <p className={styles.warnBox}>{notice.suggestions.manualReason}</p>
                )}
                <dl className={styles.evidence}>
                  {(
                    [
                      ['Issued by', notice.suggestions.issuer?.excerpt],
                      ['Reference', notice.suggestions.orderReference?.excerpt],
                      ['Classes', notice.suggestions.coveredBands.excerpt],
                    ] as const
                  ).map(
                    ([term, excerpt]) =>
                      excerpt && (
                        <div key={term}>
                          <dt>{term}</dt>
                          <dd>“{excerpt}”</dd>
                        </div>
                      ),
                  )}
                </dl>
              </>
            ) : (
              <p className={styles.muted}>
                {notice.status === 'PENDING_OCR'
                  ? 'Still reading. You can open the document and start typing.'
                  : 'Open the document and enter its details.'}
              </p>
            )}
          </section>

          <form className={styles.card} onSubmit={handleConfirmNotice}>
            <div className={styles.formGroup}>
              <h2>Check the details</h2>
              <p className={styles.hint}>Suggestions can be wrong. You have the final say.</p>
            </div>
            <div className={styles.formGroup}>
              <label htmlFor="notice-issuer" className={styles.label}>
                Issued by
              </label>
              <input
                id="notice-issuer"
                className={styles.input}
                value={issuer}
                onChange={(e) => {
                  editedFields.current.add('issuer');
                  setIssuer(e.target.value);
                }}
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
                onChange={(e) => {
                  editedFields.current.add('orderReference');
                  setOrderReference(e.target.value);
                }}
                required
              />
            </div>
            <div className={styles.formGroup}>
              <label htmlFor="notice-cause" className={styles.label}>
                Reason for closure
              </label>
              <select
                id="notice-cause"
                className={styles.input}
                value={cause}
                onChange={(e) => {
                  editedFields.current.add('cause');
                  setCause(e.target.value as ClosureCause);
                }}
              >
                <option value="COLD_WAVE">Cold wave</option>
                <option value="DENSE_FOG">Dense fog</option>
                <option value="WINTER_BREAK">Winter break extended</option>
                <option value="OTHER">Another reason</option>
              </select>
            </div>
            <DateListInput
              id="notice-dates"
              label="Closure dates"
              dates={dates}
              onChange={(next) => {
                editedFields.current.add('dates');
                setDates(next);
              }}
            />
            <BandPicker legend="Students covered" bands={bands} onToggle={toggleBand} />
            <button
              type="submit"
              className={styles.buttonPrimary}
              disabled={submitting || dates.length === 0 || bands.length === 0}
            >
              Confirm details
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
