import { Link, Outlet } from 'react-router-dom';
import styles from './StaffShell.module.css';

export function StaffLayout() {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link to="/staff" className={styles.brand}>
            PoshanPass Staff Workspace
          </Link>
          <nav className={styles.nav} aria-label="Staff navigation">
            <Link to="/staff" className={styles.navLink}>
              Campaigns
            </Link>
            <Link to="/staff/notices/new" className={styles.navLink}>
              New notice
            </Link>
            <Link to="/staff/campaigns/demo-campaign" className={styles.navLink}>
              Sample campaign
            </Link>
            <Link to="/staff/campaigns/demo-campaign/pickup" className={styles.navLink}>
              Pickup station
            </Link>
          </nav>
        </div>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}
