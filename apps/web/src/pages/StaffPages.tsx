import { Link } from 'react-router-dom';
import { useStaffAuth } from './StaffLayout.js';
import styles from './StaffShell.module.css';

export function StaffHomePage() {
  const { session } = useStaffAuth();

  return (
    <section aria-labelledby="staff-home-heading">
      <div className={styles.card}>
        <span className={styles.badge}>
          {session ? `Signed in: ${session.role}` : 'Unauthenticated Shell'}
        </span>
        <h1 id="staff-home-heading">Scoped campaigns</h1>
        <p className={styles.muted}>
          {session
            ? `Active scope: ${session.displayLabel}. Role-specific campaign actions are enforced at the API.`
            : 'Sign in above to preview your role-scoped workspace.'}
        </p>
        <p>
          {(!session || session.role === 'COORDINATOR') && (
            <>
              <Link to="/staff/notices/new">Upload closure notice</Link>
              {' · '}
            </>
          )}
          <Link to="/staff/campaigns/demo-campaign">Inspect demo campaign shell</Link>
          {session?.role === 'OPERATOR' && (
            <>
              {' · '}
              <Link to="/staff/campaigns/demo-campaign/pickup">Open pickup station</Link>
            </>
          )}
        </p>
      </div>
    </section>
  );
}

export function StaffNoticeNewPage() {
  const { session } = useStaffAuth();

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
          <p className={styles.muted}>
            Presigned S3 upload, Textract English/Hindi extraction review, and manual entry connect
            in Phase 4.
          </p>
        )}
      </div>
    </section>
  );
}
