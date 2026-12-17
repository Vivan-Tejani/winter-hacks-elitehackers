import { Link, useParams } from 'react-router-dom';
import styles from './StaffShell.module.css';

export function StaffCampaignDetailPage() {
  const { id = 'demo-campaign' } = useParams();

  return (
    <section aria-labelledby="campaign-detail-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Phase 1 Route Shell</span>
        <h1 id="campaign-detail-heading">Campaign: {id}</h1>
        <p className={styles.muted}>
          Drafting, two-source distinct-identity approval, atomic pass publication, demo delivery
          previews, and reconciliation CSV connect in Phases 4–6.
        </p>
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
        <span className={styles.badge}>Phase 1 Route Shell</span>
        <h1 id="pickup-station-heading">Pickup station — {id}</h1>
        <p className={styles.muted}>
          Single 10-digit code lookup and idempotent handover confirmation connect in Phase 6.
        </p>
      </div>
    </section>
  );
}
