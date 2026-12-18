import type { MissedPickupSummary } from '@poshanpass/domain';
import { useStaffAuth } from '../pages/StaffLayout.js';
import styles from '../pages/StaffShell.module.css';

export function emptyMessage(summary: MissedPickupSummary['summary']) {
  if (!summary.closedCampaigns) return 'No closed campaigns yet.';
  if (!summary.totalAffectedStudents) return 'No missed pickups recorded.';
  return null;
}

export function AwaitingClosure({ count }: { count: number }) {
  if (!count) return null;
  return (
    <p className={styles.hint}>
      {count} {count === 1 ? 'campaign is' : 'campaigns are'} awaiting closure and excluded from
      these totals.
    </p>
  );
}

export function FollowUpError({ status, retry }: { status: number; retry: () => void }) {
  const { signOut } = useStaffAuth();
  const messages: Record<number, string> = {
    401: 'Your session has expired.',
    403: 'You do not have access to these pickup records.',
    404: 'The student list has changed.',
    409: 'Pickup records don’t match. Check the campaign reports.',
  };
  return (
    <div className={styles.errorBox} role="alert">
      {messages[status] ?? 'Unable to load missed pickups.'}{' '}
      {status !== 403 && (
        <button
          type="button"
          className={styles.linkButton}
          onClick={status === 401 ? signOut : retry}
        >
          {status === 401 ? 'Return to sign-in' : status === 404 ? 'Refresh list' : 'Retry'}
        </button>
      )}
    </div>
  );
}
