import { useState } from 'react';
import { getAuthMode } from '../auth/staffAuth.js';
import { isStill, setStill } from '../lib/motion.js';
import styles from '../pages/StaffShell.module.css';

export function SiteFooter() {
  const [still, setStillState] = useState(isStill);
  const toggle = () => {
    setStill(!still);
    setStillState(!still);
  };

  return (
    <footer className={styles.footer}>
      <p>
        Chandanpur, its school and every record here are made up.
        {getAuthMode() === 'local-demo' && ' This copy uses local stand-ins for AWS.'}
      </p>
      <button type="button" className={styles.motionToggle} onClick={toggle}>
        {still ? 'Play motion' : 'Pause motion'}
      </button>
    </footer>
  );
}
