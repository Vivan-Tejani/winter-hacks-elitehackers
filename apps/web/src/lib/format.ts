import type {
  ApprovalOrder,
  Campaign,
  CampaignState,
  ClosureCause,
  StaffRole,
  StudentBand,
} from '@poshanpass/domain';

export function formatGrams(grams: number, lang: 'en' | 'hi' = 'en'): string {
  return grams >= 1000
    ? `${Number((grams / 1000).toFixed(2))} ${lang === 'hi' ? 'किलो' : 'kg'}`
    : `${grams} ${lang === 'hi' ? 'ग्राम' : 'g'}`;
}

export const ROLE_LABELS: Record<StaffRole, string> = {
  COORDINATOR: 'Coordinator',
  APPROVER: 'Approver',
  OPERATOR: 'Operator',
};

export const STATE_LABELS: Record<CampaignState, string> = {
  DRAFT: 'Draft',
  IN_REVIEW: 'In review',
  APPROVED: 'Approved',
  PUBLISHED: 'Published',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
};

export const BAND_LABELS: Record<StudentBand, string> = {
  BAL_VATIKA: 'Bal Vatika',
  PRIMARY: 'Primary (I–V)',
  UPPER_PRIMARY: 'Upper primary (VI–VIII)',
};

export function formatClass(grade: string): string {
  return grade === 'BAL_VATIKA' ? 'Bal Vatika' : `Class ${grade}`;
}

export const APPROVAL_LABELS: Record<ApprovalOrder['status'], string> = {
  PENDING: 'Not checked yet',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
};

/** "19–21 January 2026", or both months when the dates span more than one. */
export function formatDateSpan(dates: readonly string[]): string {
  const sorted = [...dates].sort();
  const first = sorted[0];
  const last = sorted.at(-1);
  if (!first || !last) return 'No dates';
  const part = (iso: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...options }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  const full = { day: 'numeric', month: 'long', year: 'numeric' } as const;
  if (first === last) return part(first, full);
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return `${part(first, { day: 'numeric' })}–${part(last, full)}`;
  }
  return `${part(first, full)} – ${part(last, full)}`;
}

/** Keep every approved day visible, including gaps between school days. */
export function formatSchoolDates(dates: readonly string[]): string {
  const months = new Map<string, number[]>();
  for (const date of [...dates].sort()) {
    const month = date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)?.push(Number(date.slice(8)));
  }
  const label = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return Array.from(months, ([month, days]) =>
    days.join(', ') + ' ' + label.format(new Date(month + '-01T00:00:00Z')),
  ).join(' · ');
}

const CAUSE_TITLES: Record<ClosureCause, string> = {
  COLD_WAVE: 'Cold wave',
  DENSE_FOG: 'Dense fog',
  WINTER_BREAK: 'Winter break',
  OTHER: 'School',
};

export function campaignTitle(campaign: Campaign): string {
  const dates = campaign.snapshot?.approvedWorkingDates;
  const cause = CAUSE_TITLES[campaign.snapshot?.closureCause ?? 'OTHER'];
  return dates ? `${cause} closure, ${formatDateSpan(dates)}` : 'New campaign';
}

/** One plain sentence telling this person what happens next. */
export function nextStep(campaign: Campaign, role: StaffRole, nowMs: number): string {
  const ended = nowMs >= Date.parse(campaign.pickupWindow.endsAt);
  switch (campaign.state) {
    case 'DRAFT':
      return role === 'COORDINATOR'
        ? 'Check the dates, students and pickup time, then submit for approval.'
        : 'Waiting for the school coordinator to submit this.';
    case 'IN_REVIEW':
      return role === 'APPROVER'
        ? 'Open both documents, verify the approval order, then approve or return the draft.'
        : 'Waiting for the district approver to review this.';
    case 'APPROVED':
      return role === 'COORDINATOR'
        ? 'Publish to give every included family a pickup pass.'
        : 'Waiting for the school coordinator to publish the passes.';
    case 'PUBLISHED':
      if (ended) {
        return role === 'APPROVER'
          ? 'Pickup has ended. Close the campaign to finish the record.'
          : 'Pickup has ended. Waiting for the approver to close the campaign.';
      }
      return role === 'OPERATOR'
        ? 'Open the pickup station to check codes and confirm handovers.'
        : 'Passes are live. Collections appear here as families pick up.';
    case 'CLOSED':
      return 'Finished. The final report is ready to download.';
    case 'CANCELLED':
      return 'Cancelled. Food already collected stays in the report.';
  }
}
