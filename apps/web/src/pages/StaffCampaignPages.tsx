import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ApprovalOrder, Campaign, NoticeRecord } from '@poshanpass/domain';
import { apiFetch } from '../api/client.js';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

interface CampaignDetailResponse {
  campaign: Campaign;
  notice: NoticeRecord | null;
  approval: ApprovalOrder | null;
}

export function StaffCampaignDetailPage() {
  const { id = 'demo-campaign' } = useParams();
  const { session } = useStaffAuth();
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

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
        if (!cancelled) {
          setDetail(res);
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

  const handleAction = async (action: 'submit' | 'return' | 'approve' | 'cancel' | 'close') => {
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
      setStatusMessage(`Campaign moved to ${res.campaign.state} (version ${res.campaign.version}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action}`);
    }
  };

  return (
    <section aria-labelledby="campaign-detail-heading">
      <div className={styles.card}>
        <span className={styles.badge}>
          {detail ? `${detail.campaign.state} · v${detail.campaign.version}` : 'Phase 4 Review & Draft Shell'}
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
            {id === 'demo-campaign' || id === 'new'
              ? 'Drafting, two-source distinct-identity review, atomic date reservations, and publication connect to live API records when a saved campaign ID is opened.'
              : 'Loading campaign record…'}
          </p>
        ) : (
          <>
            <p>
              <strong>Pickup site:</strong> {detail.campaign.pickupSite.label} ·{' '}
              <strong>Planned:</strong> {detail.campaign.snapshot?.totalStudents ?? 0} students,{' '}
              {detail.campaign.snapshot?.totalPlannedGrainGrams ?? 0} g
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

            {session?.role === 'APPROVER' && detail.campaign.state === 'IN_REVIEW' && (
              <div className={styles.card}>
                <div className={styles.formGroup}>
                  <label htmlFor="review-reason" className={styles.label}>
                    Reason (required if returning)
                  </label>
                  <input
                    id="review-reason"
                    className={styles.input}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
                <div className={styles.nav}>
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
                </div>
              </div>
            )}
          </>
        )}
        <p>
          <Link to={`/staff/campaigns/${encodeURIComponent(id)}/pickup`}>
            Open pickup station shell
          </Link>
        </p>
      </div>
    </section>
  );
}

export function StaffPickupPage() {
  const { id = 'demo-campaign' } = useParams();

  return (
    <section aria-labelledby="pickup-station-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Operator Screen</span>
        <h1 id="pickup-station-heading">Pickup station — {id}</h1>
        <p className={styles.muted}>
          Single 10-digit code lookup and idempotent handover confirmation connect in Phase 6.
        </p>
      </div>
    </section>
  );
}
