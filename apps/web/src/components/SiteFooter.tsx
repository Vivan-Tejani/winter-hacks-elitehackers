import { getAuthMode } from '../auth/staffAuth.js';
import styles from '../pages/StaffShell.module.css';

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <p>
        Chandanpur, its school and every record here are made up.
        {getAuthMode() === 'local-demo' && ' This copy uses local stand-ins for AWS.'}
      </p>
    </footer>
  );
}
