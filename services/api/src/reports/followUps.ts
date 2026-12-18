import {
  assertStaffAuthorized,
  DomainError,
  findMissedPickups,
  isClosedPickupWindow,
  MissedPickupReportSchema,
  ReviewSummarySchema,
  ReviewListSchema,
  reviewState,
  schoolDate,
  summarizeMissedPickups,
  type MissedPickupReport,
  MissedPickupSummarySchema,
  type MissedPickupWindow,
  type StaffAssignment,
} from '@poshanpass/domain';
import type { PoshanPassRepository } from '../repos/types.js';

const CAMPAIGN_BATCH_SIZE = 4;

interface ReportParams {
  repo: Pick<PoshanPassRepository, 'listCampaignsBySchool' | 'getCampaign' | 'listCampaignPasses'>;
  staff: StaffAssignment;
  nowMs?: number;
  highPriorityMisses?: number;
  closureTimes?: Map<string, string>;
}

/** Student-level records are restricted to the school's coordinator. */
export async function buildMissedPickupReport(params: ReportParams): Promise<MissedPickupReport> {
  return MissedPickupReportSchema.parse(await readHistory(params, 'follow-ups:list'));
}

/** Preserve the original totals-only report for callers without review storage. */
export async function buildMissedPickupSummary(params: ReportParams) {
  return MissedPickupSummarySchema.parse(await readSummaryHistory(params));
}

async function readSummaryHistory(params: ReportParams) {
  try {
    return await readHistory(params, 'follow-ups:summary');
  } catch (error) {
    if (error instanceof DomainError && error.code === 'INCONSISTENT_HISTORY') {
      throw new DomainError(
        'INCONSISTENT_HISTORY',
        'Pickup history is incomplete. Check the school reports.',
      );
    }
    throw error;
  }
}

export async function reviewQueue(
  params: ReportParams & { repo: PoshanPassRepository },
  summaryOnly: boolean,
) {
  const closureTimes = new Map<string, string>();
  const scoped = { ...params, closureTimes };
  const report = summaryOnly
    ? await readSummaryHistory(scoped)
    : await readHistory(scoped, 'follow-ups:list');
  const saved = new Map(
    (await params.repo.listReviews(report.schoolId)).map((row) => [row.studentId, row]),
  );
  const today = schoolDate(Date.parse(report.generatedAt));
  const items = report.items.map((student) => {
    const { review } = reviewState(
      saved.get(student.studentId),
      student.history.map((h) => h.campaignId),
      params.staff.cognitoSub,
      today,
      closureTimes,
    );
    return { ...student, review };
  });
  // Preserve the detector's priority order within the overdue and remaining groups.
  items.sort((a, b) => Number(b.review.overdue) - Number(a.review.overdue));
  const open = items.filter((row) => row.review.status !== 'REVIEWED');
  const summary = {
    ...report.summary,
    openStudents: open.length,
    reviewedStudents: items.length - open.length,
    overdueStudents: open.filter((row) => row.review.overdue).length,
    openRepeatStudents: open.filter((row) => row.isRepeat).length,
  };
  return summaryOnly
    ? ReviewSummarySchema.parse({ ...report, summary })
    : ReviewListSchema.parse({ ...report, summary, items });
}

async function readHistory(
  params: ReportParams,
  action: 'follow-ups:list' | 'follow-ups:summary',
): Promise<MissedPickupReport> {
  const { repo, staff, nowMs = Date.now() } = params;
  assertStaffAuthorized(staff, action, {
    schoolId: staff.schoolId,
    districtId: staff.districtId,
  });

  return readSchoolHistory(repo, staff, nowMs, params.highPriorityMisses, params.closureTimes);
}

// Shared by authorised requests and the scheduled school job. Check every indexed campaign.
export async function readSchoolHistory(
  repo: ReportParams['repo'],
  scope: Pick<StaffAssignment, 'schoolId' | 'districtId'>,
  nowMs: number,
  highPriorityMisses?: number,
  closedAt?: Map<string, string>,
) {
  const windows: MissedPickupWindow[] = [];
  const seen = new Set<string>();
  let awaitingClosureCount = 0;
  let cursor: string | null = null;
  do {
    const page = await repo.listCampaignsBySchool(scope.schoolId, { cursor });
    cursor = page.nextCursor;
    for (let i = 0; i < page.items.length; i += CAMPAIGN_BATCH_SIZE) {
      const batch = page.items.slice(i, i + CAMPAIGN_BATCH_SIZE);
      await Promise.all(
        batch.map(async ({ campaignId }) => {
          if (seen.has(campaignId)) return;
          seen.add(campaignId);

          // The school index can lag a close or cancellation. Recheck the base record.
          const campaign = await repo.getCampaign(campaignId);
          if (!campaign || campaign.campaignId !== campaignId) {
            throw new DomainError(
              'INCONSISTENT_HISTORY',
              'Campaign history is incomplete. Refresh and retry.',
            );
          }
          if (scope.schoolId !== campaign.schoolId || scope.districtId !== campaign.districtId) {
            throw new DomainError('FORBIDDEN', 'Campaign is outside this school or district.');
          }
          if (campaign.state === 'PUBLISHED' && Date.parse(campaign.pickupWindow.endsAt) <= nowMs) {
            awaitingClosureCount++;
          }
          if (!isClosedPickupWindow(campaign, nowMs)) return;

          // CLOSED is a terminal state. Only these campaigns have final pickup records.
          const passes = await repo.listCampaignPasses(campaignId);
          const window = findMissedPickups(campaign, passes, nowMs);
          if (window) {
            windows.push(window);
            closedAt?.set(campaignId, campaign.closedAt!);
          }
        }),
      );
    }
  } while (cursor !== null);

  return summarizeMissedPickups({
    schoolId: scope.schoolId,
    nowMs,
    windows,
    awaitingClosureCount,
    ...(highPriorityMisses !== undefined ? { highPriorityMisses } : {}),
  });
}
