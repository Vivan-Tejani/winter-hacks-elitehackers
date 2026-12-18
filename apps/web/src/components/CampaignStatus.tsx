import type { CampaignState } from '@poshanpass/domain';
import { STATE_LABELS } from '../lib/format.js';
import styles from '../pages/StaffShell.module.css';

const TONES: Record<CampaignState, string | undefined> = {
  DRAFT: styles.toneNeutral,
  IN_REVIEW: styles.toneWarn,
  APPROVED: styles.toneInfo,
  PUBLISHED: styles.toneOk,
  CLOSED: styles.toneNeutral,
  CANCELLED: styles.toneDanger,
};

export function StatePill({ state }: { state: CampaignState }) {
  return (
    <span className={`${styles.pill} ${TONES[state]}`} data-testid="campaign-state">
      {STATE_LABELS[state]}
    </span>
  );
}

const STEPS = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'CLOSED'] as const;

export function CampaignSteps({ state }: { state: CampaignState }) {
  if (state === 'CANCELLED') return null;
  const current = STEPS.indexOf(state);
  return (
    <ol className={styles.steps} aria-label="Campaign progress">
      {STEPS.map((step, index) => (
        <li
          key={step}
          className={index < current ? styles.stepDone : index === current ? styles.stepCurrent : ''}
          aria-current={index === current ? 'step' : undefined}
        >
          <span>{STATE_LABELS[step]}</span>
        </li>
      ))}
    </ol>
  );
}
