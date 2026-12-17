import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  ApprovalOrder,
  Campaign,
  NoticeRecord,
  School,
  StaffAssignment,
  StudentBand,
} from '@poshanpass/domain';
import { ApiClientError, apiFetch, getApiOrigin } from '../api/client.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

interface CampaignDetailResponse {
  campaign: Campaign;
  notice: NoticeRecord | null;
  approval: ApprovalOrder | null;
}

interface DeliveryPreviewItem {
  previewLabel: string;
  studentRef: string;
  grade: string;
  band: string;
  grainGrams: number;
  materialCostPaise: number | null;
  state: string;
  passPath: string;
  groupedCode: string;
  expiresAt: string;
  englishMessage: string;
  hindiMessage: string;
}

interface ReportSummary {
  campaignId: string;
  state: string;
  totals: {
    issuedCount: number;
    collectedCount: number;
    uncollectedCount: number;
    plannedGrainGrams: number;
    collectedGrainGrams: number;
    uncollectedGrainGrams: number;
    plannedMaterialCostPaise: number | null;
  };
  uncollectedReasons: {
    OPEN: number;
    UPCOMING: number;
    ENDED: number;
    CANCELLED: number;
  };
}

function defaultOpenWindowIso(): { startsAt: string; endsAt: string } {
  const now = Date.now();
  const startsAt = new Date(now - 30 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const endsAt = new Date(now + 2 * 60 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return { startsAt, endsAt };
}

function NewCampaignDraftSection() {
  const { session } = useStaffAuth();
  const navigate = useNavigate();
  const [school, setSchool] = useState<School | null>(null);
  const [notices, setNotices] = useState<NoticeRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalOrder[]>([]);

  const [selectedNoticeId, setSelectedNoticeId] = useState('');
  const [selectedApprovalId, setSelectedApprovalId] = useState('');
  const [datesCsv, setDatesCsv] = useState('2026-01-19, 2026-01-20, 2026-01-21');
  const [bands, setBands] = useState<StudentBand[]>(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY']);
  const [pickupSiteId, setPickupSiteId] = useState('');
  const [defaults] = useState(() => defaultOpenWindowIso());
  const [startsAt, setStartsAt] = useState(defaults.startsAt);
  const [endsAt, setEndsAt] = useState(defaults.endsAt);

  // Separate approval upload state
  const [approvalFile, setApprovalFile] = useState<File | null>(null);
  const [approvalIssuer, setApprovalIssuer] = useState('Fictional District Administration');
  const [approvalRef, setApprovalRef] = useState('DEMO/FSA/ORDER/2026-09');

  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
        if (me.school?.pickupSites[0]) {
          setPickupSiteId(me.school.pickupSites[0].siteId);
        }

        const [noticesRes, approvalsRes] = await Promise.all([
          apiFetch<{ items: NoticeRecord[] }>(
            `/v1/schools/${encodeURIComponent(me.staff.schoolId)}/notices`,
            { token: session.token },
          ),
          apiFetch<{ items: ApprovalOrder[] }>(
            `/v1/schools/${encodeURIComponent(me.staff.schoolId)}/approvals`,
            { token: session.token },
          ),
        ]);
        if (cancelled) return;
        const confirmed = noticesRes.items.filter((n) => n.status === 'CONFIRMED');
        setNotices(confirmed);
        if (confirmed[0]) setSelectedNoticeId(confirmed[0].noticeId);
        setApprovals(approvalsRes.items);
        if (approvalsRes.items[0]) setSelectedApprovalId(approvalsRes.items[0].approvalId);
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
      const contentType =
        approvalFile.type === 'image/jpeg' || approvalFile.type === 'image/png'
          ? approvalFile.type
          : 'application/pdf';
      const createdFile = await apiFetch<{
        file: { fileId: string };
        upload: { uploadUrl: string; fields: Record<string, string> };
      }>('/v1/files', {
        method: 'POST',
        token: session.token,
        body: { purpose: 'APPROVAL_ORDER', contentType },
      });

      if (createdFile.upload.uploadUrl.startsWith('/')) {
        const upRes = await fetch(`${getApiOrigin()}${createdFile.upload.uploadUrl}`, {
          method: 'PUT',
          body: approvalFile,
        });
        if (!upRes.ok) throw new Error(`Approval upload failed (${upRes.status})`);
      } else {
        const formData = new FormData();
        for (const [k, v] of Object.entries(createdFile.upload.fields)) {
          formData.append(k, v);
        }
        formData.append('file', approvalFile);
        const upRes = await fetch(createdFile.upload.uploadUrl, { method: 'POST', body: formData });
        if (!upRes.ok) throw new Error(`Approval upload failed (${upRes.status})`);
      }

      await apiFetch(`/v1/files/${encodeURIComponent(createdFile.file.fileId)}/complete`, {
        method: 'POST',
        token: session.token,
      });

      const approvedDates = datesCsv
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      const createdApproval = await apiFetch<{ approval: ApprovalOrder }>('/v1/approvals', {
        method: 'POST',
        token: session.token,
        body: {
          fileId: createdFile.file.fileId,
          issuer: approvalIssuer,
          orderReference: approvalRef,
          approvedDates,
          approvedBands: bands,
        },
      });

      setApprovals((prev) => [createdApproval.approval, ...prev]);
      setSelectedApprovalId(createdApproval.approval.approvalId);
      setStatusMessage(`Attached approval order ${createdApproval.approval.orderReference}.`);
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
      const selectedDates = datesCsv
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);

      const res = await apiFetch<{ campaign: Campaign }>('/v1/campaigns', {
        method: 'POST',
        token: session.token,
        body: {
          noticeId: selectedNoticeId,
          approvalId: selectedApprovalId,
          policyJurisdiction: 'DEMO-DIST-SIM',
          policyVersion: 1,
          selectedDates,
          selectedBands: bands,
          pickupSiteId,
          pickupWindow: {
            startsAt,
            endsAt,
            timezone: 'Asia/Kolkata',
          },
        },
      });
      navigate(`/staff/campaigns/${encodeURIComponent(res.campaign.campaignId)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create campaign draft');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-labelledby="new-campaign-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Coordinator Draft</span>
        <h1 id="new-campaign-heading">New campaign draft</h1>
        {error && (
          <div className={styles.errorBox} role="alert">
            {error}
          </div>
        )}
        {statusMessage && (
          <div className={styles.badge} role="status">
            {statusMessage}
          </div>
        )}

        <form className={`${styles.card} ${styles.sourceApprovalPanel}`} onSubmit={handleAttachApproval}>
          <h2>1. Attach separate distribution approval order</h2>
          <div className={styles.formGroup}>
            <label htmlFor="approval-file" className={styles.label}>
              Approval order document (PDF, JPEG, or PNG)
            </label>
            <input
              id="approval-file"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={(e) => setApprovalFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="approval-issuer" className={styles.label}>
              Approval issuer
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
              Approval reference
            </label>
            <input
              id="approval-ref"
              className={styles.input}
              value={approvalRef}
              onChange={(e) => setApprovalRef(e.target.value)}
              required
            />
          </div>
          <button
            type="submit"
            className={styles.buttonSecondary}
            disabled={!session || !approvalFile || submitting}
          >
            Attach approval order
          </button>
        </form>

        <form onSubmit={handleCreateDraft}>
          <h2>2. Campaign allocation & pickup schedule</h2>
          <div className={styles.formGroup}>
            <label htmlFor="draft-notice" className={styles.label}>
              Verified closure notice
            </label>
            <select
              id="draft-notice"
              className={styles.input}
              value={selectedNoticeId}
              onChange={(e) => setSelectedNoticeId(e.target.value)}
              required
            >
              <option value="">Select confirmed notice</option>
              {notices.map((n) => (
                <option key={n.noticeId} value={n.noticeId}>
                  {n.orderReference} ({n.confirmedDates.join(', ')})
                </option>
              ))}
            </select>
          </div>

          <div className={styles.formGroup}>
            <label htmlFor="draft-approval" className={styles.label}>
              Separate distribution approval
            </label>
            <select
              id="draft-approval"
              className={styles.input}
              value={selectedApprovalId}
              onChange={(e) => setSelectedApprovalId(e.target.value)}
              required
            >
              <option value="">Select approval order</option>
              {approvals.map((a) => (
                <option key={a.approvalId} value={a.approvalId}>
                  {a.orderReference} ({a.status})
                </option>
              ))}
            </select>
          </div>

          <div className={styles.formGroup}>
            <label htmlFor="draft-dates" className={styles.label}>
              Explicit covered working dates (ISO YYYY-MM-DD, comma-separated)
            </label>
            <input
              id="draft-dates"
              className={styles.input}
              value={datesCsv}
              onChange={(e) => setDatesCsv(e.target.value)}
              required
            />
          </div>

          <fieldset className={styles.formGroup}>
            <legend className={styles.label}>Student bands</legend>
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

          <div className={styles.formGroup}>
            <label htmlFor="draft-site" className={styles.label}>
              Pickup site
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

          <div className={styles.splitGrid}>
            <div className={styles.formGroup}>
              <label htmlFor="draft-start" className={styles.label}>
                Pickup starts (UTC ISO)
              </label>
              <input
                id="draft-start"
                className={styles.input}
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                required
              />
            </div>
            <div className={styles.formGroup}>
              <label htmlFor="draft-end" className={styles.label}>
                Pickup ends (UTC ISO)
              </label>
              <input
                id="draft-end"
                className={styles.input}
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                required
              />
            </div>
          </div>

          <button
            type="submit"
            className={styles.buttonPrimary}
            disabled={!session || !selectedNoticeId || !selectedApprovalId || submitting}
          >
            Create campaign draft
          </button>
        </form>
      </div>
    </section>
  );
}

export function StaffCampaignDetailPage() {
  const { id = 'demo-campaign' } = useParams();
  const { session } = useStaffAuth();
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null);
  const [previews, setPreviews] = useState<DeliveryPreviewItem[]>([]);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadReport = async (campaignId: string, token: string) => {
    const rep = await apiFetch<ReportSummary>(
      `/v1/campaigns/${encodeURIComponent(campaignId)}/report?format=json`,
      { token },
    );
    setReport(rep);
  };

  useEffect(() => {
    if (!session || id === 'demo-campaign' || id === 'new') {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setError(null);
        const res = await apiFetch<CampaignDetailResponse>(
          `/v1/campaigns/${encodeURIComponent(id)}`,
          { token: session.token },
        );
        if (cancelled) return;
        setDetail(res);

        if (res.campaign.state === 'PUBLISHED' && session.role === 'COORDINATOR') {
          const passesRes = await apiFetch<{ items: DeliveryPreviewItem[] }>(
            `/v1/campaigns/${encodeURIComponent(id)}/passes`,
            { token: session.token },
          );
          if (!cancelled) {
            setPreviews(passesRes.items);
          }
        } else if (!cancelled) {
          setPreviews([]);
        }

        if (
          (session.role === 'COORDINATOR' || session.role === 'APPROVER') &&
          (res.campaign.state === 'PUBLISHED' ||
            res.campaign.state === 'CLOSED' ||
            res.campaign.state === 'CANCELLED')
        ) {
          const rep = await apiFetch<ReportSummary>(
            `/v1/campaigns/${encodeURIComponent(id)}/report?format=json`,
            { token: session.token },
          );
          if (!cancelled) {
            setReport(rep);
          }
        } else if (!cancelled) {
          setReport(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load campaign');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, id]);

  if (id === 'new') {
    return <NewCampaignDraftSection />;
  }

  const handleVerifyApproval = async () => {
    if (!session || !detail?.approval) return;
    try {
      setError(null);
      const res = await apiFetch<{ approval: ApprovalOrder }>(
        `/v1/approvals/${encodeURIComponent(detail.approval.approvalId)}`,
        {
          method: 'PATCH',
          token: session.token,
          body: { status: 'VERIFIED' },
        },
      );
      setDetail({ ...detail, approval: res.approval });
      setStatusMessage(`Approval order ${res.approval.orderReference} verified.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify approval order');
    }
  };

  const handleAction = async (
    action: 'submit' | 'return' | 'approve' | 'publish' | 'cancel' | 'close',
  ) => {
    if (!session || !detail) return;
    try {
      setError(null);
      const res = await apiFetch<{ campaign: Campaign }>(
        `/v1/campaigns/${encodeURIComponent(detail.campaign.campaignId)}/actions/${action}`,
        {
          method: 'POST',
          token: session.token,
          body: {
            expectedVersion: detail.campaign.version,
            ...(reason.trim().length > 0 ? { reason: reason.trim() } : {}),
          },
        },
      );
      setDetail({ ...detail, campaign: res.campaign });
      setStatusMessage(
        `Campaign moved to ${res.campaign.state} (version ${res.campaign.version}).`,
      );

      if (res.campaign.state === 'PUBLISHED' && session.role === 'COORDINATOR') {
        const passesRes = await apiFetch<{ items: DeliveryPreviewItem[] }>(
          `/v1/campaigns/${encodeURIComponent(res.campaign.campaignId)}/passes`,
          { token: session.token },
        );
        setPreviews(passesRes.items);
      } else {
        setPreviews([]);
      }

      if (
        (session.role === 'COORDINATOR' || session.role === 'APPROVER') &&
        (res.campaign.state === 'PUBLISHED' ||
          res.campaign.state === 'CLOSED' ||
          res.campaign.state === 'CANCELLED')
      ) {
        await loadReport(res.campaign.campaignId, session.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action}`);
    }
  };

  const handleDownloadCsv = async () => {
    if (!session || !detail) return;
    try {
      setError(null);
      const res = await fetch(
        `${getApiOrigin()}/v1/campaigns/${encodeURIComponent(detail.campaign.campaignId)}/report?format=csv`,
        { headers: { Authorization: `Bearer ${session.token}` } },
      );
      if (!res.ok) {
        throw new Error(`CSV download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `poshanpass-report-${detail.campaign.campaignId}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download CSV');
    }
  };

  return (
    <section aria-labelledby="campaign-detail-heading">
      <div className={styles.card}>
        <span className={styles.badge}>
          {detail
            ? `${detail.campaign.state} · v${detail.campaign.version}`
            : 'Phase 6 Campaign & Reconciliation Shell'}
        </span>
        <h1 id="campaign-detail-heading">Campaign: {id}</h1>
        {error && (
          <div className={styles.errorBox} role="alert">
            {error}
          </div>
        )}
        {statusMessage && (
          <div className={styles.badge} role="status">
            {statusMessage}
          </div>
        )}
        {!detail ? (
          <p className={styles.muted}>
            {id === 'demo-campaign'
              ? 'Drafting, two-source distinct-identity review, atomic pass publication, demo delivery previews, and reconciliation reports load here when viewing a saved campaign.'
              : 'Loading campaign record…'}
          </p>
        ) : (
          <>
            <p>
              <strong>Pickup site:</strong> {detail.campaign.pickupSite.label} ·{' '}
              <strong>Planned:</strong> {detail.campaign.snapshot?.totalStudents ?? 0} students,{' '}
              {detail.campaign.snapshot?.totalPlannedGrainGrams ?? 0} g ·{' '}
              <strong>Issued:</strong> {detail.campaign.issuedCount}
            </p>
            <div className={styles.splitGrid}>
              <div className={`${styles.card} ${styles.sourceNoticePanel}`}>
                <span className={styles.badge}>Source 1: Closure Notice</span>
                <h2>{detail.notice?.orderReference ?? 'Not linked'}</h2>
                <p className={styles.muted}>
                  {detail.notice?.issuer} · Dates: {detail.notice?.confirmedDates.join(', ')}
                </p>
              </div>
              <div className={`${styles.card} ${styles.sourceApprovalPanel}`}>
                <span className={styles.badgeWarn}>Source 2: Distribution Approval</span>
                <h2>{detail.approval?.orderReference ?? 'Not linked'}</h2>
                <p className={styles.muted}>
                  {detail.approval?.issuer} · Status: {detail.approval?.status}
                </p>
                {session?.role === 'APPROVER' && detail.approval?.status === 'PENDING' && (
                  <button
                    type="button"
                    className={styles.buttonSecondary}
                    onClick={handleVerifyApproval}
                  >
                    Verify approval order
                  </button>
                )}
              </div>
            </div>

            {session?.role === 'COORDINATOR' && detail.campaign.state === 'DRAFT' && (
              <button
                type="button"
                className={styles.buttonPrimary}
                onClick={() => handleAction('submit')}
              >
                Submit for approval
              </button>
            )}

            {session?.role === 'COORDINATOR' && detail.campaign.state === 'APPROVED' && (
              <button
                type="button"
                className={styles.buttonPrimary}
                onClick={() => handleAction('publish')}
              >
                Publish all passes
              </button>
            )}

            {session?.role === 'APPROVER' &&
              (detail.campaign.state === 'IN_REVIEW' ||
                detail.campaign.state === 'APPROVED' ||
                detail.campaign.state === 'PUBLISHED') && (
                <div className={styles.card}>
                  <div className={styles.formGroup}>
                    <label htmlFor="review-reason" className={styles.label}>
                      Reason (required for return or cancellation)
                    </label>
                    <input
                      id="review-reason"
                      className={styles.input}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </div>
                  <div className={styles.nav}>
                    {detail.campaign.state === 'IN_REVIEW' && (
                      <>
                        <button
                          type="button"
                          className={styles.buttonPrimary}
                          onClick={() => handleAction('approve')}
                        >
                          Approve & reserve dates
                        </button>
                        <button
                          type="button"
                          className={styles.buttonSecondary}
                          onClick={() => handleAction('return')}
                        >
                          Return draft
                        </button>
                      </>
                    )}
                    {detail.campaign.state === 'PUBLISHED' && (
                      <button
                        type="button"
                        className={styles.buttonPrimary}
                        onClick={() => handleAction('close')}
                      >
                        Close campaign
                      </button>
                    )}
                    {(detail.campaign.state === 'APPROVED' ||
                      detail.campaign.state === 'PUBLISHED') && (
                      <button
                        type="button"
                        className={styles.buttonSecondary}
                        onClick={() => handleAction('cancel')}
                      >
                        Cancel campaign
                      </button>
                    )}
                  </div>
                </div>
              )}
          </>
        )}
        <p>
          <Link to={`/staff/campaigns/${encodeURIComponent(id)}/pickup`}>
            Open pickup station
          </Link>
        </p>
      </div>

      {report && (
        <section className={styles.card} aria-labelledby="reconciliation-heading">
          <span className={styles.badge}>Reconciliation</span>
          <h2 id="reconciliation-heading">Foodgrain reconciliation summary</h2>
          <p>
            <strong>Issued:</strong> {report.totals.issuedCount} ·{' '}
            <strong>Collected:</strong> {report.totals.collectedCount} ·{' '}
            <strong>Uncollected:</strong> {report.totals.uncollectedCount}
          </p>
          <p>
            <strong>Planned grain:</strong> {report.totals.plannedGrainGrams} g ·{' '}
            <strong>Collected grain:</strong> {report.totals.collectedGrainGrams} g ·{' '}
            <strong>Remaining:</strong> {report.totals.uncollectedGrainGrams} g
          </p>
          <p className={styles.muted}>
            Uncollected reasons — Open: {report.uncollectedReasons.OPEN}, Upcoming:{' '}
            {report.uncollectedReasons.UPCOMING}, Ended: {report.uncollectedReasons.ENDED},
            Cancelled: {report.uncollectedReasons.CANCELLED}
          </p>
          <button type="button" className={styles.buttonPrimary} onClick={handleDownloadCsv}>
            Download CSV report
          </button>
        </section>
      )}

      {previews.length > 0 && (
        <section aria-labelledby="delivery-previews-heading">
          <h2 id="delivery-previews-heading">Demo delivery previews ({previews.length})</h2>
          {previews.map((item) => (
            <article key={item.studentRef} className={styles.card}>
              <span className={styles.badgeWarn}>{item.previewLabel}</span>
              <h3>
                {item.studentRef} · Grade {item.grade} ({item.band})
              </h3>
              <p>
                <strong>Foodgrain:</strong> {item.grainGrams} g · <strong>Code:</strong>{' '}
                <code>{item.groupedCode}</code>
              </p>
              <p className={styles.muted} lang="hi">
                {item.hindiMessage}
              </p>
              <p className={styles.muted}>{item.englishMessage}</p>
              <Link to={item.passPath}>Open mobile pass preview</Link>
            </article>
          ))}
        </section>
      )}
    </section>
  );
}

interface LookupResult {
  status: string;
  studentRef: string;
  grade: string;
  band: string;
  grainGrams: number;
  materialCostPaise: number | null;
  canRedeem: boolean;
  receipt?: {
    receiptId: string;
    collectedAt: string;
    grainGrams: number;
  };
}

interface PendingRedeem {
  campaignId: string;
  code: string;
  idempotencyKey: string;
}

const PENDING_REDEEM_KEY = 'poshanpass.pickup.pending';

function loadPendingRedeem(campaignId: string): PendingRedeem | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_REDEEM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingRedeem>;
    if (
      parsed.campaignId === campaignId &&
      typeof parsed.code === 'string' &&
      typeof parsed.idempotencyKey === 'string'
    ) {
      return parsed as PendingRedeem;
    }
    return null;
  } catch {
    return null;
  }
}

export function StaffPickupPage() {
  const { id = 'demo-campaign' } = useParams();
  const { session } = useStaffAuth();
  const [codeInput, setCodeInput] = useState('');
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [receipt, setReceipt] = useState<LookupResult['receipt'] | null>(null);
  const [pending, setPending] = useState<PendingRedeem | null>(() => loadPendingRedeem(id));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError(null);
    setReceipt(null);
    try {
      const res = await apiFetch<LookupResult>(
        `/v1/campaigns/${encodeURIComponent(id)}/pickup/lookup`,
        {
          method: 'POST',
          token: session.token,
          body: { code: codeInput },
        },
      );
      setLookup(res);
      if (res.receipt) {
        setReceipt(res.receipt);
      }
    } catch (err) {
      setLookup(null);
      setError(err instanceof Error ? err.message : 'Code lookup failed');
    } finally {
      setSubmitting(false);
    }
  };

  const executeRedeem = async (op: PendingRedeem) => {
    if (!session) return;
    setSubmitting(true);
    setError(null);
    window.sessionStorage.setItem(PENDING_REDEEM_KEY, JSON.stringify(op));
    setPending(op);

    try {
      const res = await apiFetch<{
        receipt: NonNullable<LookupResult['receipt']>;
        idempotentReplay: boolean;
      }>(`/v1/campaigns/${encodeURIComponent(op.campaignId)}/pickup/redeem`, {
        method: 'POST',
        token: session.token,
        headers: { 'Idempotency-Key': op.idempotencyKey },
        body: { code: op.code },
      });

      window.sessionStorage.removeItem(PENDING_REDEEM_KEY);
      setPending(null);
      setReceipt(res.receipt);
      if (lookup) {
        setLookup({ ...lookup, status: 'COLLECTED', canRedeem: false, receipt: res.receipt });
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode >= 400 && err.statusCode < 500) {
        window.sessionStorage.removeItem(PENDING_REDEEM_KEY);
        setPending(null);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? `${err.message} If connectivity dropped, retry the same pending confirmation.`
            : 'Confirmation failed; retry pending confirmation.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async () => {
    const idempotencyKey = window.crypto.randomUUID();
    await executeRedeem({
      campaignId: id,
      code: codeInput,
      idempotencyKey,
    });
  };

  return (
    <section aria-labelledby="pickup-station-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Operator Screen</span>
        <h1 id="pickup-station-heading">Pickup station — {id}</h1>
        {session && session.role !== 'OPERATOR' && (
          <p className={styles.errorBox} role="alert">
            Only an operator assigned to this pickup site can look up and confirm handovers.
          </p>
        )}

        <form onSubmit={handleLookup}>
          <div className={styles.formGroup}>
            <label htmlFor="pickup-code-input" className={styles.label}>
              10-digit pickup code
            </label>
            <input
              id="pickup-code-input"
              className={styles.input}
              inputMode="numeric"
              placeholder="0123 456 789"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              required
            />
          </div>
          <button
            type="submit"
            className={styles.buttonPrimary}
            disabled={!session || submitting}
          >
            Check code
          </button>
        </form>

        {error && (
          <div className={styles.errorBox} role="alert">
            {error}
          </div>
        )}

        {pending && !receipt && (
          <div className={styles.card} role="status">
            <p className={styles.muted}>
              Pending confirmation saved (key: <code>{pending.idempotencyKey}</code>).
            </p>
            <button
              type="button"
              className={styles.buttonSecondary}
              disabled={submitting}
              onClick={() => executeRedeem(pending)}
            >
              Retry pending confirmation
            </button>
          </div>
        )}

        {lookup && (
          <div className={styles.card}>
            <span className={styles.badge}>{lookup.status}</span>
            <h2>
              {lookup.studentRef} · {lookup.grainGrams} g
            </h2>
            <p className={styles.muted}>
              Grade {lookup.grade} ({lookup.band})
            </p>
            {lookup.canRedeem && !receipt && (
              <button
                type="button"
                className={styles.buttonPrimary}
                disabled={submitting}
                onClick={handleConfirm}
              >
                Confirm pickup ({lookup.grainGrams} g)
              </button>
            )}
          </div>
        )}

        {receipt && (
          <div className={styles.card} role="status">
            <span className={styles.badge}>Handover Confirmed</span>
            <h2>Receipt {receipt.receiptId}</h2>
            <p>
              <strong>Quantity:</strong> {receipt.grainGrams} g · <strong>Collected at:</strong>{' '}
              {receipt.collectedAt}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
