import { useCallback, useEffect } from 'react';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { readHistory, useFollowUpRead, type StudentRow } from '../api/followUps.js';
import { formatGrams, formatSchoolDates } from '../lib/format.js';
import styles from '../pages/StaffShell.module.css';
import ui from '../pages/StaffFollowUps.module.css';
import { FollowUpError } from './FollowUpStatus.js';
import { RecoveryRequest } from '../pages/RecoveriesPage.js';
import { ReviewPanel } from './ReviewPanel.js';

interface HistoryProps {
  onSaved: (complete: boolean) => void;
  row: StudentRow;
  schoolId: string;
  token: string;
  onInvalid: (status: number) => void;
}

export function MissedPickupHistory({ row, schoolId, token, onInvalid, onSaved }: HistoryProps) {
  const load = useCallback(
    (signal: AbortSignal) => readHistory(token, schoolId, row, signal),
    [token, schoolId, row],
  );
  const { data, error, retry } = useFollowUpRead(load);
  // A changed list, failed reconciliation or lost access invalidates the whole view.
  useEffect(() => {
    if (error !== undefined && [401, 403, 404, 409].includes(error)) onInvalid(error);
  }, [error, onInvalid]);

  if (error !== undefined) return <FollowUpError status={error} retry={retry} />;
  if (!data)
    return (
      <p role="status" className={styles.muted}>
        Loading pickup history…
      </p>
    );
  return (
    <>
      <h3>Missed pickup history · {row.studentRef}</h3>
      <ol className={ui.timeline}>
        {data.student.history.map(
          ({ campaignId, pickupWindow, approvedWorkingDates, grainGrams }) => (
            <li key={campaignId}>
              <div>
                {data.newCampaignIds.includes(campaignId) && (
                  <span className={styles.pill + ' ' + styles.toneWarn}>New miss</span>
                )}{' '}
                <strong>{formatPickupWindow(pickupWindow, 'en')} IST</strong>
                <p className={styles.muted}>
                  School days covered · {formatSchoolDates(approvedWorkingDates)}
                </p>
              </div>
              <strong>{formatGrams(grainGrams)}</strong>
            </li>
          ),
        )}
      </ol>
      <ReviewPanel detail={data} token={token} onInvalid={onInvalid} onSaved={onSaved} />
      {data.review.status === 'REVIEWED' && <RecoveryRequest detail={data} token={token} />}
    </>
  );
}
