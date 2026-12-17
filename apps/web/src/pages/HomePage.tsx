import { Link } from 'react-router-dom';
import styles from './StaffShell.module.css';

export function HomePage() {
  return (
    <main className={styles.main}>
      <div className={styles.card}>
        <span className={styles.badge}>Prototype Shell</span>
        <h1>PoshanPass</h1>
        <p className={styles.muted}>
          Authorised winter food distribution workflow prototype using synthetic data and AWS
          services.
        </p>
        <nav aria-label="Primary entry points" className={styles.nav}>
          <Link to="/staff" className={styles.navLink}>
            Staff workspace
          </Link>
          <Link to="/pass" className={styles.navLink}>
            Family pass shell
          </Link>
        </nav>
      </div>
    </main>
  );
}
