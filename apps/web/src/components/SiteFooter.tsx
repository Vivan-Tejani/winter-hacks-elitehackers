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
        PoshanPass demo · Chandanpur and its distribution records are fictional.
        {getAuthMode() === 'local-demo' && ' Running locally with simulated services.'}
      </p>
      <button type="button" className={styles.motionToggle} onClick={toggle}>
        {still ? 'Play motion' : 'Pause motion'}
      </button>
    </footer>
  );
}
