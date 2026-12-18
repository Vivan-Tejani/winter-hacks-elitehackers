import { z } from 'zod';
import { IsoCalendarDateSchema, UtcTimestampSchema } from './dates.js';
import { DomainError } from './errors.js';
import { PickupWindowSchema, type Campaign, type PassRecord } from './schemas.js';

export const DEFAULT_HIGH_PRIORITY_MISSES = 2;

export const MissedPickupSchema = z.object({
  campaignId: z.string().min(1),
  pickupWindow: PickupWindowSchema,
  approvedWorkingDates: z.array(IsoCalendarDateSchema).min(1),
  grainGrams: z.number().int().positive(),
});

// Only these fields can appear in a list row. Histories belong to the detail view.
export const MissedPickupListItemSchema = z.object({
  studentId: z.string().min(1),
  studentRef: z.string().min(1),
  missedCount: z.number().int().positive(),
  uncollectedGrams: z.number().int().positive(),
  lastMissedAt: UtcTimestampSchema,
  isRepeat: z.boolean(),
  priority: z.enum(['NORMAL', 'HIGH']),
});

export const MissedPickupStudentSchema = MissedPickupListItemSchema.extend({
  history: z.array(MissedPickupSchema).min(1),
});
export type MissedPickupStudent = z.infer<typeof MissedPickupStudentSchema>;

const ReportMetadataSchema = z.object({
  schoolId: z.string().min(1),
  generatedAt: UtcTimestampSchema,
});

export const MissedPickupSummarySchema = ReportMetadataSchema.extend({
  summary: z.object({
    closedCampaigns: z.number().int().nonnegative(),
    awaitingClosureCount: z.number().int().nonnegative(),
    totalAffectedStudents: z.number().int().nonnegative(),
    totalMissedPickups: z.number().int().nonnegative(),
    repeatMissStudents: z.number().int().nonnegative(),
    totalUncollectedGrams: z.number().int().nonnegative(),
  }),
});
export type MissedPickupSummary = z.infer<typeof MissedPickupSummarySchema>;

export const MissedPickupListSchema = MissedPickupSummarySchema.extend({
  items: z.array(MissedPickupListItemSchema),
});
export type MissedPickupList = z.infer<typeof MissedPickupListSchema>;

export const MissedPickupDetailSchema = ReportMetadataSchema.extend({
  student: MissedPickupStudentSchema,
});
export type MissedPickupDetail = z.infer<typeof MissedPickupDetailSchema>;

// Internal report used by the detector. HTTP handlers project it onto a single view.
export const MissedPickupReportSchema = MissedPickupSummarySchema.extend({
  items: z.array(MissedPickupStudentSchema),
});
export type MissedPickupReport = z.infer<typeof MissedPickupReportSchema>;

// Retain only the history needed for follow-up once a campaign has been checked.
export interface MissedPickupWindow {
  schoolId: string;
  campaignId: string;
  pickupWindow: Campaign['pickupWindow'];
  approvedWorkingDates: string[];
  students: Pick<PassRecord, 'studentId' | 'studentRef' | 'grainGrams'>[];
}

export function isClosedPickupWindow(campaign: Campaign, nowMs: number): boolean {
  return campaign.state === 'CLOSED' && Date.parse(campaign.pickupWindow.endsAt) <= nowMs;
}

/** Fail on inconsistent records before labelling any student as having missed a pickup. */
export function findMissedPickups(
  campaign: Campaign,
  passes: readonly PassRecord[],
  nowMs: number,
): MissedPickupWindow | null {
  if (!isClosedPickupWindow(campaign, nowMs)) return null;

  const inconsistent = () =>
    new DomainError(
      'INCONSISTENT_HISTORY',
      `Pickup history for ${campaign.campaignId} does not reconcile. Check the campaign report.`,
    );
  const { snapshot, publishedAt, closedAt, issuedCount } = campaign;
  if (!publishedAt || !closedAt || !snapshot) throw inconsistent();
  if (Date.parse(closedAt) > nowMs) return null;
  if (
    Date.parse(closedAt) < Date.parse(campaign.pickupWindow.endsAt) ||
    Date.parse(closedAt) < Date.parse(publishedAt)
  )
    throw inconsistent();

  const remaining = new Map(snapshot.allocations.map((a) => [a.studentId, a]));
  if (
    passes.length !== issuedCount ||
    snapshot.totalStudents !== issuedCount ||
    snapshot.allocations.length !== issuedCount ||
    remaining.size !== issuedCount
  )
    throw inconsistent();

  const students: MissedPickupWindow['students'] = [];
  let collectedCount = 0;
  let collectedGrams = 0;
  for (const pass of passes) {
    const { studentId, studentRef, grainGrams, receipt } = pass;
    const allocation = remaining.get(studentId);
    if (
      pass.campaignId !== campaign.campaignId ||
      allocation?.grainGrams !== grainGrams ||
      allocation.studentRef !== studentRef
    ) {
      throw inconsistent();
    }
    // A second pass for this student would otherwise count the same window twice.
    remaining.delete(studentId);
    if (pass.state === 'COLLECTED') {
      if (receipt?.grainGrams !== grainGrams) throw inconsistent();
      collectedCount++;
      collectedGrams += grainGrams;
    } else {
      if (receipt) throw inconsistent();
      if (pass.state === 'ISSUED') students.push({ studentId, studentRef, grainGrams });
    }
  }
  if (
    collectedCount !== campaign.collectedCount ||
    collectedGrams !== campaign.collectedGrainGrams
  ) {
    throw inconsistent();
  }
  return {
    schoolId: campaign.schoolId,
    campaignId: campaign.campaignId,
    pickupWindow: campaign.pickupWindow,
    approvedWorkingDates: snapshot.approvedWorkingDates,
    students,
  };
}

/** One row per student. A five-day allocation is still just one pickup opportunity. */
export function summarizeMissedPickups(params: {
  schoolId: string;
  windows: readonly MissedPickupWindow[];
  nowMs: number;
  awaitingClosureCount?: number;
  highPriorityMisses?: number;
}): MissedPickupReport {
  const {
    schoolId,
    windows,
    nowMs,
    awaitingClosureCount = 0,
    highPriorityMisses = DEFAULT_HIGH_PRIORITY_MISSES,
  } = params;
  if (!Number.isSafeInteger(highPriorityMisses) || highPriorityMisses < 2) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'High priority requires at least two missed pickups.',
    );
  }

  const byStudent = new Map<string, MissedPickupStudent>();
  const seenCampaigns = new Set<string>();
  let totalMissedPickups = 0;
  let totalUncollectedGrams = 0;

  // Oldest first so the most recent missed pass supplies the display reference.
  const chronological = windows.toSorted(
    (a, b) =>
      Date.parse(a.pickupWindow.endsAt) - Date.parse(b.pickupWindow.endsAt) ||
      a.campaignId.localeCompare(b.campaignId),
  );
  for (const window of chronological) {
    const { campaignId, pickupWindow, approvedWorkingDates } = window;
    if (window.schoolId !== schoolId || seenCampaigns.has(campaignId)) continue;
    seenCampaigns.add(campaignId);
    for (const { studentId, studentRef, grainGrams } of window.students) {
      let row = byStudent.get(studentId);
      if (row?.history.at(-1)?.campaignId === campaignId) {
        throw new DomainError('INCONSISTENT_HISTORY', 'Duplicate student in a pickup window.');
      }
      if (!row) {
        row = {
          studentId,
          studentRef,
          missedCount: 0,
          uncollectedGrams: 0,
          history: [],
          lastMissedAt: pickupWindow.endsAt,
          isRepeat: false,
          priority: 'NORMAL',
        };
        byStudent.set(studentId, row);
      }
      row.studentRef = studentRef;
      row.lastMissedAt = pickupWindow.endsAt;
      row.history.push({ campaignId, pickupWindow, approvedWorkingDates, grainGrams });
      row.missedCount++;
      row.uncollectedGrams += grainGrams;
      row.isRepeat = row.missedCount >= 2;
      row.priority = row.missedCount >= highPriorityMisses ? 'HIGH' : 'NORMAL';
      totalMissedPickups++;
      totalUncollectedGrams += grainGrams;
    }
  }
  const items = [...byStudent.values()].sort(
    (a, b) =>
      b.missedCount - a.missedCount ||
      Date.parse(b.lastMissedAt) - Date.parse(a.lastMissedAt) ||
      a.studentRef.localeCompare(b.studentRef) ||
      a.studentId.localeCompare(b.studentId),
  );
  return {
    schoolId,
    generatedAt: new Date(nowMs).toISOString(),
    summary: {
      closedCampaigns: seenCampaigns.size,
      awaitingClosureCount,
      totalAffectedStudents: items.length,
      totalMissedPickups,
      repeatMissStudents: items.filter((row) => row.isRepeat).length,
      totalUncollectedGrams,
    },
    items,
  };
}
