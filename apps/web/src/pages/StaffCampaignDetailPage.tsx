import { StockPanel } from '../components/StockPanel.js';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ApprovalOrder, Campaign, NoticeRecord } from '@poshanpass/domain';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { apiFetch, getApiOrigin } from '../api/client.js';
import { CampaignDraftForm } from '../components/CampaignDraftForm.js';
import { PassRegister, type DeliveryPreviewItem } from '../components/PassRegister.js';
import { CampaignSteps, StatePill } from '../components/CampaignStatus.js';
import { DocumentPreview } from '../components/DocumentPreview.js';
import {
  APPROVAL_LABELS,
  BAND_LABELS,
  campaignTitle,
  formatDateSpan,
  formatGrams,
  nextStep,
} from '../lib/format.js';
import { formatCalendarDate, formatIst } from '../lib/ist.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

interface AuditEntry {
  auditId: string;
  action: string;
  timestamp: string;
  reason?: string;
}

interface CampaignDetailResponse {
  campaign: Campaign;
  notice: NoticeRecord | null;
  approval: ApprovalOrder | null;
  audit: AuditEntry[];
}

interface ReportSummary {
  totals: {
    issuedCount: number;
    collectedCount: number;
    uncollectedCount: number;
    plannedGrainGrams: number;
    collectedGrainGrams: number;
  };
  uncollectedReasons: { OPEN: number; UPCOMING: number; ENDED: number; CANCELLED: number };
}

type CampaignAction = 'submit' | 'return' | 'approve' | 'publish' | 'cancel' | 'close';

const ACTION_DONE: Record<CampaignAction, string> = {
  submit: 'Submitted for approval',
  return: 'Returned to the coordinator',
  approve: 'Approved and dates reserved',
  publish: 'Passes published',
  cancel: 'Cancelled',
  close: 'Closed',
};

const REFRESH_MS = 10_000;

/** Newest first. Pickups share one row, or a busy day would bury every other step. */
function historyRows(audit: AuditEntry[]): (AuditEntry & { label: string })[] {
  const newest = [...audit].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const pickups = newest.filter((entry) => entry.action === 'pickup:redeem');
  return newest
    .filter((entry) => entry.action !== 'pickup:redeem' || entry === pickups[0])
    .map((entry) => ({
      ...entry,
      label:
        entry.action !== 'pickup:redeem'
          ? (ACTION_DONE[entry.action as CampaignAction] ?? entry.action)
          : pickups.length === 1
            ? '1 pickup confirmed'
            : `${pickups.length} pickups confirmed, the last`,
    }));
}

export function StaffCampaignDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { session } = useStaffAuth();
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null);
  const [previews, setPreviews] = useState<DeliveryPreviewItem[]>([]);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  usePageTitle(
    id === 'new' ? 'Plan a campaign' : detail ? campaignTitle(detail.campaign) : 'Campaign',
  );

  const path = `/v1/campaigns/${encodeURIComponent(id)}`;

  useEffect(() => {
    if (!session || id === 'new') return;
    const { token, role } = session;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<CampaignDetailResponse>(path, { token });
        const { state } = res.campaign;
        const hasReport =
          role !== 'OPERATOR' &&
          (state === 'PUBLISHED' || state === 'CLOSED' || state === 'CANCELLED');
        const [passes, rep] = await Promise.all([
          state === 'PUBLISHED' && role === 'COORDINATOR'
            ? apiFetch<{ items: DeliveryPreviewItem[] }>(`${path}/passes?limit=80`, { token })
            : null,
          hasReport ? apiFetch<ReportSummary>(`${path}/report?format=json`, { token }) : null,
        ]);
        if (cancelled) return;
        setLoadError(null);
        setDetail(res);
        setPreviews(passes?.items ?? []);
        setReport(rep);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'This campaign could not be opened.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, id, path, reloadCount]);

  // Keep collections current while pickup is running.
  const isLive = detail?.campaign.state === 'PUBLISHED';
  useEffect(() => {
    if (!isLive) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setReloadCount((n) => n + 1);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isLive]);

  if (id === 'new') {
    return (
      <CampaignDraftForm
        onSaved={(campaign) =>
          navigate(`/staff/campaigns/${encodeURIComponent(campaign.campaignId)}`)
        }
      />
    );
  }

  if (!detail || !session) {
    return (
      <section className={styles.stack}>
        {loadError ? (
          <div className={styles.errorBox} role="alert">
            {loadError}
          </div>
        ) : (
          <p className={styles.muted}>Loading campaign…</p>
        )}
        <p>
          <Link to="/staff">Back to campaigns</Link>
        </p>
      </section>
    );
  }

  const { campaign, notice, approval, audit } = detail;
  const { role, token } = session;
  const { state, snapshot } = campaign;
  const windowEnded = Date.now() >= Date.parse(campaign.pickupWindow.endsAt);
  const returnReason = audit.filter((entry) => entry.action === 'return').at(-1)?.reason;
  const canCancel = role === 'APPROVER' && (state === 'APPROVED' || state === 'PUBLISHED');

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      setStatusMessage(await work());
      setReason('');
      setReloadCount((n) => n + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const act = (action: CampaignAction) =>
    run(async () => {
      await apiFetch(`${path}/actions/${action}`, {
        method: 'POST',
        token,
        body: {
          expectedVersion: campaign.version,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      });
      return `${ACTION_DONE[action]}.`;
    });

  const verifyApproval = () =>
    run(async () => {
      if (!approval) throw new Error('No approval order is attached.');
      await apiFetch(`/v1/approvals/${encodeURIComponent(approval.approvalId)}`, {
        method: 'PATCH',
        token,
        body: { status: 'VERIFIED' },
      });
      return 'Approval order verified.';
    });

  const downloadCsv = async () => {
    try {
      setActionError(null);
      const res = await fetch(`${getApiOrigin()}${path}/report?format=csv`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`The report could not be downloaded (${res.status}).`);
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `poshanpass-report-${campaign.campaignId}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The report could not be downloaded.');
    }
  };

  const primary = (label: string, action: CampaignAction) => (
    <button
      type="button"
      className={styles.buttonPrimary}
      disabled={busy}
      onClick={() => act(action)}
    >
      {label}
    </button>
  );

  return (
    <section className={styles.stack} aria-labelledby="campaign-detail-heading">
      <div>
        <Link to="/staff">All campaigns</Link>
        <div className={styles.pageHead}>
          <h1 id="campaign-detail-heading">
            {/* Keeps "21–23" on one line on a phone. */}
            {campaignTitle(campaign)
              .split(/(\d+–\d+)/)
              .map((part, i) => (i % 2 ? <span key={i} className={styles.noWrap}>{part}</span> : part))}
          </h1>
          <StatePill state={state} />
        </div>
      </div>
      <CampaignSteps state={state} />
      {(role === 'COORDINATOR' || role === 'APPROVER') && (
        <StockPanel key={campaign.pickupSite.siteId} token={token} siteId={campaign.pickupSite.siteId}
          canRecord={role === 'COORDINATOR'} refresh={reloadCount}
          {...(state === 'APPROVED' && snapshot ? { requiredGrams: snapshot.totalPlannedGrainGrams } : {})}>
          {!editing && role === 'COORDINATOR' && state === 'APPROVED' &&
            primary('Publish all passes', 'publish')}
        </StockPanel>
      )}

      {loadError && (
        <div className={styles.errorBox} role="alert">
          {loadError}
        </div>
      )}

      {!editing && (
        <section className={styles.nextPanel} aria-label="What to do next">
          <p>{nextStep(campaign, role, Date.now())}</p>
          {state === 'DRAFT' && returnReason && (
            <div className={styles.warnBox}>
              <strong>Returned by the approver:</strong> {returnReason}
            </div>
          )}

          {role === 'COORDINATOR' && state === 'DRAFT' && (
            <div className={styles.nav}>
              {primary('Submit for approval', 'submit')}
              <button
                type="button"
                className={styles.buttonSecondary}
                onClick={() => {
                  setStatusMessage(null);
                  setEditing(true);
                }}
              >
                Edit draft
              </button>
            </div>
          )}
          {role === 'OPERATOR' && state === 'PUBLISHED' && (
            <div>
              <Link
                className={styles.buttonPrimary}
                to={`/staff/campaigns/${encodeURIComponent(id)}/pickup`}
              >
                Open pickup station
              </Link>
            </div>
          )}
          {role === 'APPROVER' && state === 'IN_REVIEW' && (
            <div>
              {approval?.status === 'VERIFIED' ? (
                primary('Approve and reserve dates', 'approve')
              ) : (
                <button
                  type="button"
                  className={styles.buttonPrimary}
                  disabled={busy || !approval}
                  onClick={verifyApproval}
                >
                  Verify approval order
                </button>
              )}
            </div>
          )}
          {role === 'APPROVER' &&
            state === 'PUBLISHED' &&
            (windowEnded ? (
              <div>{primary('Close campaign', 'close')}</div>
            ) : (
              <p className={styles.hint}>
                You can close this campaign after {formatIst(campaign.pickupWindow.endsAt)}.
              </p>
            ))}

          {role === 'APPROVER' && (state === 'IN_REVIEW' || canCancel) && (
            <div>
              <label htmlFor="review-reason" className={styles.label}>
                {canCancel ? 'Need to stop it? Give a reason' : 'Something wrong? Say what to fix'}
              </label>
              <div className={styles.reasonRow}>
                <input
                  id="review-reason"
                  className={styles.input}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <button
                  type="button"
                  className={styles.buttonSecondary}
                  disabled={busy || !reason.trim()}
                  onClick={() => act(canCancel ? 'cancel' : 'return')}
                >
                  {canCancel ? 'Cancel campaign' : 'Return draft'}
                </button>
              </div>
            </div>
          )}

          <div aria-live="polite">
            {statusMessage && <div className={styles.successBox}>{statusMessage}</div>}
          </div>
          {actionError && (
            <div className={styles.errorBox} role="alert">
              {actionError}
            </div>
          )}
        </section>
      )}

      {editing && state === 'DRAFT' && role === 'COORDINATOR' ? (
        <CampaignDraftForm
          existing={campaign}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setStatusMessage('Draft saved.');
            setReloadCount((n) => n + 1);
          }}
        />
      ) : (
        <>
          {report && (
            <section
              className={`${styles.card} ${styles.stack}`}
              aria-labelledby="report-heading"
              data-testid="report"
            >
              <div className={styles.pageHead}>
                <h2 id="report-heading">
                  {report.totals.collectedCount} of {report.totals.issuedCount} families collected
                </h2>
                <button type="button" className={styles.buttonSecondary} onClick={downloadCsv}>
                  Download CSV report
                </button>
              </div>
              <div className={styles.bar} aria-hidden="true">
                <span
                  style={{
                    width: `${(100 * report.totals.collectedCount) / Math.max(1, report.totals.issuedCount)}%`,
                  }}
                />
              </div>
              <dl className={styles.facts}>
                <div>
                  <dt>Grain planned</dt>
                  <dd className={styles.big}>{formatGrams(report.totals.plannedGrainGrams)}</dd>
                </div>
                <div>
                  <dt>Grain collected</dt>
                  <dd className={styles.big} data-testid="grain-collected">
                    {formatGrams(report.totals.collectedGrainGrams)}
                  </dd>
                </div>
                <div>
                  <dt>Not collected</dt>
                  <dd className={styles.big}>{report.totals.uncollectedCount}</dd>
                  <dd className={styles.hint}>{uncollectedNote(report.uncollectedReasons)}</dd>
                </div>
              </dl>
            </section>
          )}

          <section className={styles.card} aria-labelledby="plan-heading">
            <h2 id="plan-heading" className="sr-only">
              Plan
            </h2>
            <dl className={styles.facts}>
              <div>
                <dt>Students</dt>
                <dd className={styles.big} data-testid="plan-students">
                  {snapshot?.totalStudents ?? 0}
                </dd>
              </div>
              <div>
                <dt>Foodgrain</dt>
                <dd className={styles.big} data-testid="plan-grain">
                  {formatGrams(snapshot?.totalPlannedGrainGrams ?? 0)}
                </dd>
              </div>
              <div>
                <dt>School days</dt>
                <dd>
                  {snapshot?.approvedWorkingDates.map((date) => (
                    <div key={date}>{formatCalendarDate(date)}</div>
                  ))}
                </dd>
              </div>
              <div>
                <dt>Pickup</dt>
                <dd>
                  {campaign.pickupSite.label}
                  <br />
                  {formatPickupWindow(campaign.pickupWindow, 'en')} IST
                </dd>
              </div>
            </dl>
            <dl className={`${styles.facts} ${styles.factsSplit}`}>
              {snapshot?.bandSummaries
                .filter((band) => band.studentCount > 0)
                .map((band) => (
                  <div key={band.band}>
                    <dt>{BAND_LABELS[band.band]}</dt>
                    <dd>
                      {band.studentCount} {band.studentCount === 1 ? 'student' : 'students'},{' '}
                      {formatGrams(band.grainGrams)}
                    </dd>
                  </div>
                ))}
            </dl>
          </section>

          <div className={styles.splitGrid}>
            <SourceCard
              title="Closure notice"
              question="Why meals were missed"
              record={notice}
              dates={notice?.confirmedDates}
              status="Checked by the school"
              verified={notice?.status === 'CONFIRMED'}
            >
              {notice && role !== 'OPERATOR' && (
                <DocumentPreview
                  key={notice.fileId}
                  fileId={notice.fileId}
                  label="closure notice"
                  token={token}
                />
              )}
            </SourceCard>
            <SourceCard
              title="District approval order"
              question="Who allowed the distribution"
              record={approval}
              dates={approval?.approvedDates}
              status={approval ? APPROVAL_LABELS[approval.status] : ''}
              verified={approval?.status === 'VERIFIED'}
            >
              {approval && role !== 'OPERATOR' && (
                <DocumentPreview
                  key={approval.fileId}
                  fileId={approval.fileId}
                  label="approval order"
                  token={token}
                />
              )}
            </SourceCard>
          </div>

          {previews.length > 0 && (
            <PassRegister campaign={campaign} passes={previews} windowEnded={windowEnded} />
          )}

          {audit.length > 0 && (
            <section className={styles.card} aria-labelledby="history-heading">
              <h2 id="history-heading">History</h2>
              <ol className={styles.timeline}>
                {historyRows(audit).map((entry) => (
                    <li key={entry.auditId}>
                      <span>
                        <strong>{entry.label}</strong>
                        {entry.reason && `: ${entry.reason}`}
                      </span>
                      <span className={styles.hint}>{formatIst(entry.timestamp)}</span>
                    </li>
                  ))}
              </ol>
            </section>
          )}
        </>
      )}
    </section>
  );
}

function uncollectedNote(reasons: ReportSummary['uncollectedReasons']): string {
  return (
    [
      [reasons.OPEN, 'still open'],
      [reasons.UPCOMING, 'not open yet'],
      [reasons.ENDED, 'pickup ended'],
      [reasons.CANCELLED, 'cancelled'],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`)
    .join(', ');
}

function SourceCard({
  title,
  question,
  record,
  dates,
  status,
  verified,
  children,
}: {
  title: string;
  question: string;
  record: { orderReference: string; issuer: string } | null;
  dates: string[] | undefined;
  status: string;
  verified: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`${styles.card} ${styles.cardStack}`} aria-label={title}>
      <div>
        <h2>{title}</h2>
        <p className={styles.hint}>{question}</p>
      </div>
      {record ? (
        <>
          <span className={`${styles.pill} ${verified ? styles.toneOk : styles.toneWarn}`}>
            {status}
          </span>
          <p>
            <strong>{record.orderReference}</strong>
            <br />
            {record.issuer}
            <br />
            {dates && formatDateSpan(dates)}
          </p>
        </>
      ) : (
        <p>Not linked</p>
      )}
      <div className={styles.wide}>{children}</div>
    </section>
  );
}
