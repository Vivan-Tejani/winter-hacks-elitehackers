import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type {
  ApprovalOrder,
  Campaign,
  NoticeRecord,
  School,
  StaffAssignment,
  StudentBand,
} from '@poshanpass/domain';
import { apiFetch } from '../api/client.js';
import { APPROVAL_LABELS, formatDateSpan } from '../lib/format.js';
import { demoPickupWindow, istInputToUtc, utcToIstInput } from '../lib/ist.js';
import { uploadDocument } from '../lib/uploadDocument.js';
import { useStaffAuth } from '../pages/StaffLayout.js';
import styles from '../pages/StaffShell.module.css';
import { BandPicker } from './BandPicker.js';
import { DateListInput } from './DateListInput.js';
import { FilePicker } from './FilePicker.js';

const SAMPLE_ORDER_REFERENCE = 'CHD/FCS/2026-27/112';

/** Creates a new draft, or edits `existing` when given. */
export function CampaignDraftForm({
  existing,
  onSaved,
  onCancel,
}: {
  existing?: Campaign;
  onSaved: (campaign: Campaign) => void;
  onCancel?: () => void;
}) {
  const { session } = useStaffAuth();
  const snapshot = existing?.snapshot;
  const [school, setSchool] = useState<School | null>(null);
  const [notices, setNotices] = useState<NoticeRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalOrder[]>([]);

  const [selectedNoticeId, setSelectedNoticeId] = useState(snapshot?.noticeId ?? '');
  const [selectedApprovalId, setSelectedApprovalId] = useState(snapshot?.approvalId ?? '');
  const [dates, setDates] = useState<string[]>(
    snapshot?.approvedWorkingDates ?? [],
  );
  const [bands, setBands] = useState<StudentBand[]>(
    snapshot?.approvedBands ?? ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'],
  );
  const [pickupSiteId, setPickupSiteId] = useState(existing?.pickupSite.siteId ?? '');
  const [startsAt, setStartsAt] = useState(() => existing ? utcToIstInput(existing.pickupWindow.startsAt) : '');
  const [endsAt, setEndsAt] = useState(() => existing ? utcToIstInput(existing.pickupWindow.endsAt) : '');

  // Separate approval upload state
  const [approvalFile, setApprovalFile] = useState<File | null>(null);
  const [approvalIssuer, setApprovalIssuer] = useState('');
  const [approvalRef, setApprovalRef] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const me = await apiFetch<{ staff: StaffAssignment; school: School | null }>('/v1/me', {
          token: session.token,
        });
        if (cancelled) return;
        setSchool(me.school);
        const firstSite = me.school?.pickupSites[0];
        if (firstSite) {
          setPickupSiteId((current) => current || firstSite.siteId);
        }

        const [noticesRes, approvalsRes, campaignsRes] = await Promise.all([
          apiFetch<{ items: NoticeRecord[] }>(
            `/v1/schools/${encodeURIComponent(me.staff.schoolId)}/notices`,
            { token: session.token },
          ),
          apiFetch<{ items: ApprovalOrder[] }>(
            `/v1/schools/${encodeURIComponent(me.staff.schoolId)}/approvals`,
            { token: session.token },
          ),
          apiFetch<{ items: Campaign[] }>(
            `/v1/schools/${encodeURIComponent(me.staff.schoolId)}/campaigns?limit=50`,
            { token: session.token },
          ),
        ]);
        if (cancelled) return;
        const confirmed = noticesRes.items.filter((n) => n.status === 'CONFIRMED');
        setNotices(confirmed);
        // Start a new plan from the latest confirmed notice that no campaign uses yet.
        const used = new Set(
          campaignsRes.items
            .filter((c) => c.state !== 'CANCELLED')
            .flatMap((c) => [c.snapshot?.noticeId, c.snapshot?.approvalId]),
        );
        const unused = confirmed.filter((n) => !used.has(n.noticeId));
        const latest = unused.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        if (latest && !existing) {
          setSelectedNoticeId(latest.noticeId);
          setDates(latest.confirmedDates);
          setBands(latest.coveredBands);
        }
        setLoaded(true);
        setApprovals(approvalsRes.items);
        const match = approvalsRes.items.find(
          (a) =>
            !used.has(a.approvalId) &&
            a.status !== 'REJECTED' &&
            latest?.confirmedDates.every((date) => a.approvedDates.includes(date)),
        );
        setSelectedApprovalId((current) => current || (match?.approvalId ?? ''));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load drafting context');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);

  const toggleBand = (band: StudentBand) => {
    setBands((prev) => (prev.includes(band) ? prev.filter((b) => b !== band) : [...prev, band]));
  };

  const handleAttachApproval = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || !approvalFile) return;
    setSubmitting(true);
    setError(null);
    try {
      const fileId = await uploadDocument({
        file: approvalFile,
        purpose: 'APPROVAL_ORDER',
        token: session.token,
      });

      const createdApproval = await apiFetch<{ approval: ApprovalOrder }>('/v1/approvals', {
        method: 'POST',
        token: session.token,
        body: {
          fileId,
          issuer: approvalIssuer,
          orderReference: approvalRef,
          approvedDates: dates,
          approvedBands: bands,
        },
      });

      setApprovals((prev) => [createdApproval.approval, ...prev]);
      setSelectedApprovalId(createdApproval.approval.approvalId);
      setApprovalFile(null);
      setStatusMessage(`Order ${createdApproval.approval.orderReference} attached.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to attach approval order');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError(null);
    try {
      const path = existing
        ? `/v1/campaigns/${encodeURIComponent(existing.campaignId)}`
        : '/v1/campaigns';
      const res = await apiFetch<{ campaign: Campaign }>(path, {
        method: existing ? 'PATCH' : 'POST',
        token: session.token,
        body: {
          ...(existing ? { expectedVersion: existing.version } : {}),
          noticeId: selectedNoticeId,
          approvalId: selectedApprovalId,
          policyJurisdiction: 'DEMO-DIST-SIM',
          policyVersion: 1,
          selectedDates: dates,
          selectedBands: bands,
          pickupSiteId,
          pickupWindow: {
            startsAt: istInputToUtc(startsAt),
            endsAt: istInputToUtc(endsAt),
            timezone: 'Asia/Kolkata',
          },
        },
      });
      onSaved(res.campaign);
    } catch (err) {
      setError(err instanceof Error ? err.message : existing ? 'Failed to save the draft' : 'Failed to create campaign draft');
    } finally {
      setSubmitting(false);
    }
  };

  if (loaded && notices.length === 0) {
    return (
      <section className={`${styles.card} ${styles.empty}`}>
        <h1>First, a closure notice</h1>
        <p className={styles.muted}>A campaign starts from a notice you have uploaded and checked.</p>
        <p>
          <Link to="/staff/notices/new" className={styles.buttonPrimary}>
            Upload closure notice
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section className={styles.stack} aria-labelledby="draft-heading">
      <div>
        {existing ? (
          <h2 id="draft-heading">Edit draft</h2>
        ) : (
          <h1 id="draft-heading">Plan a campaign</h1>
        )}
        <p className={styles.muted}>
          A closure notice alone does not allow food to be given out. You also need the district’s
          approval order.
        </p>
      </div>
      <div className={styles.splitGrid}>
        <form className={styles.card} onSubmit={handleCreateDraft} id="draft-form">
          <h2 className={styles.formGroup}>Who, when and where</h2>
          <div className={styles.formGroup}>
            <label htmlFor="draft-notice" className={styles.label}>
              Closure notice
            </label>
            <select
              id="draft-notice"
              className={styles.input}
              value={selectedNoticeId}
              onChange={(e) => setSelectedNoticeId(e.target.value)}
              required
            >
              <option value="">Choose a confirmed notice</option>
              {notices.map((n) => (
                <option key={n.noticeId} value={n.noticeId}>
                  {n.orderReference} ({formatDateSpan(n.confirmedDates)})
                </option>
              ))}
            </select>
          </div>
          <DateListInput
            id="draft-dates"
            label="School days covered"
            dates={dates}
            onChange={setDates}
          />
          <BandPicker legend="Students included" bands={bands} onToggle={toggleBand} />
          <div className={styles.formGroup}>
            <label htmlFor="draft-site" className={styles.label}>
              Pickup place
            </label>
            <select
              id="draft-site"
              className={styles.input}
              value={pickupSiteId}
              onChange={(e) => setPickupSiteId(e.target.value)}
              required
            >
              {(school?.pickupSites ?? []).map((site) => (
                <option key={site.siteId} value={site.siteId}>
                  {site.label}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="draft-start" className={styles.label}>
              Pickup starts (IST)
            </label>
            <input
              id="draft-start"
              type="datetime-local"
              className={styles.input}
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              required
            />
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="draft-end" className={styles.label}>
              Pickup ends (IST)
            </label>
            <input
              id="draft-end"
              type="datetime-local"
              className={styles.input}
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
              required
            />
          </div>
          <p className={styles.hint}>Set the hours when staff will be at the pickup site.</p>
          {approvals.some(order => order.approvalId === selectedApprovalId && order.orderReference === SAMPLE_ORDER_REFERENCE) && (
            <button type="button" className={styles.linkButton} onClick={() => {
              const window = demoPickupWindow(4);
              setStartsAt(window.start);
              setEndsAt(window.end);
            }}>Use a demo window open now</button>
          )}
        </form>

        <form className={styles.card} onSubmit={handleAttachApproval}>
          <h2 className={styles.formGroup}>District approval order</h2>
          {statusMessage && (
            <p className={`${styles.successBox} ${styles.formGroup}`} role="status">
              {statusMessage}
            </p>
          )}
          {approvals.length > 0 && (
            <div className={styles.formGroup}>
              <label htmlFor="draft-approval" className={styles.label}>
                Order to use
              </label>
              <select
                id="draft-approval"
                className={styles.input}
                value={selectedApprovalId}
                onChange={(e) => setSelectedApprovalId(e.target.value)}
              >
                <option value="">Choose an order</option>
                {approvals.map((a) => (
                  <option key={a.approvalId} value={a.approvalId}>
                    {a.orderReference} ({formatDateSpan(a.approvedDates)},{' '}
                    {APPROVAL_LABELS[a.status].toLowerCase()})
                  </option>
                ))}
              </select>
            </div>
          )}
          <FilePicker
            id="approval-file"
            label={approvals.length > 0 ? 'Or add another order' : 'Order document'}
            purpose="APPROVAL_ORDER"
            file={approvalFile}
            onChange={setApprovalFile}
            onSample={() => {
              setApprovalIssuer('Office of the District Collector, Chandanpur');
              setApprovalRef(SAMPLE_ORDER_REFERENCE);
            }}
          />
          <div className={styles.formGroup}>
            <label htmlFor="approval-issuer" className={styles.label}>
              Issued by
            </label>
            <input
              id="approval-issuer"
              className={styles.input}
              value={approvalIssuer}
              onChange={(e) => setApprovalIssuer(e.target.value)}
              required
            />
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="approval-ref" className={styles.label}>
              Order reference
            </label>
            <input
              id="approval-ref"
              className={styles.input}
              value={approvalRef}
              onChange={(e) => setApprovalRef(e.target.value)}
              required
            />
          </div>
          <p className={`${styles.hint} ${styles.formGroup}`}>
            The order is recorded for the school days and students chosen in this plan. The approver
            checks that against the document.
          </p>
          <button
            type="submit"
            className={styles.buttonSecondary}
            disabled={
              !session || !approvalFile || dates.length === 0 || bands.length === 0 || submitting
            }
          >
            Attach order
          </button>
        </form>
      </div>
      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
      <div className={styles.nav}>
        <button
          type="submit"
          form="draft-form"
          className={styles.buttonPrimary}
          disabled={
            !session ||
            !selectedNoticeId ||
            !selectedApprovalId ||
            dates.length === 0 ||
            bands.length === 0 ||
            submitting
          }
        >
          {existing ? 'Save draft' : 'Create draft'}
        </button>
        {onCancel && (
          <button
            type="button"
            className={styles.buttonSecondary}
            disabled={submitting}
            onClick={onCancel}
          >
            Discard changes
          </button>
        )}
        {!selectedApprovalId && (
          <span className={styles.muted}>Attach the approval order first.</span>
        )}
      </div>
    </section>
  );
}
