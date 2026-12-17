import { Link } from 'react-router-dom';
import styles from './StaffShell.module.css';

export function StaffHomePage() {
  return (
    <section aria-labelledby="staff-home-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Phase 1 Route Shell</span>
        <h1 id="staff-home-heading">Scoped campaigns</h1>
        <p className={styles.muted}>
          Cognito Managed Login (Auth Code + PKCE) and scoped campaign listing connect in Phase 3.
          Fictional prototype workspace only — no real student or household data.
        </p>
        <p>
          <Link to="/staff/notices/new">Upload closure notice</Link> or inspect{' '}
          <Link to="/staff/campaigns/demo-campaign">demo campaign shell</Link>.
        </p>
      </div>
    </section>
  );
}

export function StaffNoticeNewPage() {
  return (
    <section aria-labelledby="notice-new-heading">
      <div className={styles.card}>
        <span className={styles.badge}>Phase 1 Route Shell</span>
        <h1 id="notice-new-heading">Upload closure notice</h1>
        <p className={styles.muted}>
          Presigned S3 upload, Textract English/Hindi extraction review, and manual entry connect in
          Phase 4.
        </p>
      </div>
    </section>
  );
}
