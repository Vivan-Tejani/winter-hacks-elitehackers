import { isDateInRange, normalizeExplicitDates } from './dates.js';
import { DomainError } from './errors.js';
import { gradeToBand, type PolicyVersion, type StudentBand, validatePolicyOrThrow } from './policy.js';
import {
  type ApprovalOrder,
  type BandSummary,
  type CampaignSnapshot,
  type CampaignState,
  type FamilyPassStatus,
  type FrozenAllocation,
  MAX_CAMPAIGN_DAYS,
  MAX_CAMPAIGN_PASSES,
  MAX_SNAPSHOT_BYTES,
  type NoticeRecord,
  type PassState,
  type PickupWindow,
  type RosterEntry,
  type School,
} from './schemas.js';

export interface ExcludedRosterEntry {
  studentId: string;
  studentRef: string;
  grade: RosterEntry['grade'];
  reason: 'INACTIVE' | 'UNSUPPORTED_GRADE' | 'BAND_NOT_INCLUDED';
}

export interface CalculateAllocationInput {
  school: School;
  roster: readonly RosterEntry[];
  notice: NoticeRecord;
  approval: ApprovalOrder;
  policy: PolicyVersion;
  selectedDates: readonly string[];
  selectedBands: readonly StudentBand[];
  allowPendingApproval?: boolean;
}

export interface CalculateAllocationOutput {
  snapshot: CampaignSnapshot;
  excludedRoster: ExcludedRosterEntry[];
  snapshotBytes: number;
}

/**
 * Pure policy and eligibility calculation:
 * Computes intersection of verified notice coverage, separate approval order,
 * school eligibility, explicit working dates, selected bands, and active roster.
 */
export function calculateCampaignAllocation(
  input: CalculateAllocationInput,
): CalculateAllocationOutput {
  const { school, roster, notice, approval, selectedDates, selectedBands } = input;
  const policy = validatePolicyOrThrow(input.policy);

  if (notice.schoolId !== school.schoolId) {
    throw new DomainError('FORBIDDEN', 'Closure notice does not belong to the selected school.');
  }

  if (notice.status !== 'CONFIRMED') {
    throw new DomainError(
      'INSUFFICIENT_AUTHORITY',
      'Closure notice must be verified/confirmed before calculating an allocation.',
    );
  }

  if (approval.schoolId !== school.schoolId || approval.districtId !== school.districtId) {
    throw new DomainError('FORBIDDEN', 'Approval order does not match the school/district scope.');
  }

  if (approval.status === 'REJECTED') {
    throw new DomainError(
      'INSUFFICIENT_AUTHORITY',
      'A rejected distribution approval order cannot be used.',
    );
  }

  if (approval.status !== 'VERIFIED' && !input.allowPendingApproval) {
    throw new DomainError(
      'INSUFFICIENT_AUTHORITY',
      'A verified distribution approval order is required.',
    );
  }

  if (approval.fileId === notice.fileId) {
    throw new DomainError(
      'INSUFFICIENT_AUTHORITY',
      'Closure notice and distribution approval must reference separate source documents.',
    );
  }

  if (!policy.permittedSchoolTypes.includes(school.schoolType)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `Policy ${policy.policyId} does not permit school type ${school.schoolType}.`,
    );
  }

  const normalizedSelectedDates = normalizeExplicitDates(selectedDates);
  if (normalizedSelectedDates.length === 0) {
    throw new DomainError('VALIDATION_ERROR', 'At least one explicit working date must be selected.', [
      { field: 'selectedDates', message: 'Select at least one working date.' },
    ]);
  }
  if (normalizedSelectedDates.length > MAX_CAMPAIGN_DAYS) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `A campaign cannot cover more than ${MAX_CAMPAIGN_DAYS} dates.`,
      [{ field: 'selectedDates', message: `Maximum ${MAX_CAMPAIGN_DAYS} dates allowed.` }],
    );
  }

  const noticeDateSet = new Set(normalizeExplicitDates(notice.confirmedDates));
  const approvalDateSet = new Set(normalizeExplicitDates(approval.approvedDates));

  for (const date of normalizedSelectedDates) {
    if (!noticeDateSet.has(date)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `Date ${date} is outside the confirmed closure notice dates.`,
        [{ field: 'selectedDates', message: `${date} is not covered by the closure notice.` }],
      );
    }
    if (!approvalDateSet.has(date)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `Date ${date} is not covered by the distribution approval order.`,
        [{ field: 'selectedDates', message: `${date} is not covered by the approval order.` }],
      );
    }
    if (!isDateInRange(date, policy.effectiveFrom, policy.effectiveTo)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `Date ${date} is outside policy effective range (${policy.effectiveFrom} to ${policy.effectiveTo}).`,
        [{ field: 'selectedDates', message: `${date} falls outside policy effective dates.` }],
      );
    }
  }

  const uniqueSelectedBands = [...new Set(selectedBands)];
  if (uniqueSelectedBands.length === 0) {
    throw new DomainError('VALIDATION_ERROR', 'At least one student band must be selected.', [
      { field: 'selectedBands', message: 'Select at least one student band.' },
    ]);
  }

  const schoolBandSet = new Set(school.permittedBands);
  const policyBandSet = new Set(policy.permittedBands);
  const noticeBandSet = new Set(notice.coveredBands);
  const approvalBandSet = new Set(approval.approvedBands);

  for (const band of uniqueSelectedBands) {
    if (!schoolBandSet.has(band)) {
      throw new DomainError('VALIDATION_ERROR', `School does not support band ${band}.`, [
        { field: 'selectedBands', message: `School is not eligible for ${band}.` },
      ]);
    }
    if (!policyBandSet.has(band)) {
      throw new DomainError('VALIDATION_ERROR', `Policy does not cover band ${band}.`, [
        { field: 'selectedBands', message: `Policy does not cover ${band}.` },
      ]);
    }
    if (!noticeBandSet.has(band)) {
      throw new DomainError('VALIDATION_ERROR', `Closure notice does not cover band ${band}.`, [
        { field: 'selectedBands', message: `Closure notice excludes ${band}.` },
      ]);
    }
    if (!approvalBandSet.has(band)) {
      throw new DomainError('VALIDATION_ERROR', `Approval order does not cover band ${band}.`, [
        { field: 'selectedBands', message: `Approval order excludes ${band}.` },
      ]);
    }
  }

  const selectedBandSet = new Set(uniqueSelectedBands);
  const dayCount = normalizedSelectedDates.length;
  const allocations: FrozenAllocation[] = [];
  const excludedRoster: ExcludedRosterEntry[] = [];

  const sortedRoster = [...roster].sort((a, b) => a.studentId.localeCompare(b.studentId));
  const seenStudentIds = new Set<string>();

  for (const student of sortedRoster) {
    if (seenStudentIds.has(student.studentId)) {
      throw new DomainError('VALIDATION_ERROR', `Duplicate studentId in roster: ${student.studentId}`);
    }
    seenStudentIds.add(student.studentId);

    if (!student.active) {
      excludedRoster.push({
        studentId: student.studentId,
        studentRef: student.studentRef,
        grade: student.grade,
        reason: 'INACTIVE',
      });
      continue;
    }

    const band = gradeToBand(student.grade);
    if (band === null) {
      excludedRoster.push({
        studentId: student.studentId,
        studentRef: student.studentRef,
        grade: student.grade,
        reason: 'UNSUPPORTED_GRADE',
      });
      continue;
    }

    if (!selectedBandSet.has(band)) {
      excludedRoster.push({
        studentId: student.studentId,
        studentRef: student.studentRef,
        grade: student.grade,
        reason: 'BAND_NOT_INCLUDED',
      });
      continue;
    }

    const rate = policy.ratesByBand[band];
    if (!rate) {
      throw new DomainError('VALIDATION_ERROR', `Missing policy rate for band ${band}.`);
    }

    // grade is guaranteed to be EligibleGrade because band !== null
    allocations.push({
      studentId: student.studentId,
      studentRef: student.studentRef,
      grade: student.grade as FrozenAllocation['grade'],
      band,
      grainGrams: dayCount * rate.gramsPerDay,
      materialCostPaise: rate.paisePerDay === null ? null : dayCount * rate.paisePerDay,
    });
  }

  if (allocations.length === 0) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'No eligible active students match the selected bands and approval coverage.',
      [{ field: 'roster', message: 'Eligible roster is empty.' }],
    );
  }

  if (allocations.length > MAX_CAMPAIGN_PASSES) {
    throw new DomainError(
      'SNAPSHOT_TOO_LARGE',
      `Eligible student count (${allocations.length}) exceeds v1 campaign limit of ${MAX_CAMPAIGN_PASSES}.`,
    );
  }

  const bandSummaries: BandSummary[] = [];
  for (const band of uniqueSelectedBands) {
    const bandItems = allocations.filter((item) => item.band === band);
    if (bandItems.length === 0) {
      continue;
    }
    const bandGrain = bandItems.reduce((sum, item) => sum + item.grainGrams, 0);
    const hasCost = bandItems.some((item) => item.materialCostPaise !== null);
    const bandCost = hasCost
      ? bandItems.reduce((sum, item) => sum + (item.materialCostPaise ?? 0), 0)
      : null;
    bandSummaries.push({
      band,
      studentCount: bandItems.length,
      grainGrams: bandGrain,
      materialCostPaise: bandCost,
    });
  }

  const totalPlannedGrainGrams = allocations.reduce((sum, item) => sum + item.grainGrams, 0);
  const anyCost = allocations.some((item) => item.materialCostPaise !== null);
  const totalPlannedMaterialCostPaise = anyCost
    ? allocations.reduce((sum, item) => sum + (item.materialCostPaise ?? 0), 0)
    : null;

  const snapshot: CampaignSnapshot = {
    policyId: policy.policyId,
    policyVersion: policy.version,
    noticeId: notice.noticeId,
    noticeFileId: notice.fileId,
    noticeUpdatedAt: notice.updatedAt,
    ...(notice.closureCause ? { closureCause: notice.closureCause } : {}),
    approvalId: approval.approvalId,
    approvalFileId: approval.fileId,
    approvedWorkingDates: normalizedSelectedDates,
    approvedBands: uniqueSelectedBands,
    allocations,
    bandSummaries,
    totalStudents: allocations.length,
    totalPlannedGrainGrams,
    totalPlannedMaterialCostPaise,
  };

  const snapshotBytes = new TextEncoder().encode(JSON.stringify(snapshot)).length;
  if (snapshotBytes > MAX_SNAPSHOT_BYTES) {
    throw new DomainError(
      'SNAPSHOT_TOO_LARGE',
      `Serialized campaign snapshot (${snapshotBytes} bytes) exceeds limit (${MAX_SNAPSHOT_BYTES} bytes).`,
    );
  }

  return {
    snapshot,
    excludedRoster,
    snapshotBytes,
  };
}

/**
 * Derives the guardian-visible status from pass state, campaign state, and current UTC time.
 */
export function computeFamilyPassStatus(
  passState: PassState,
  campaignState: CampaignState,
  pickupWindow: PickupWindow,
  nowUtcMs: number = Date.now(),
): FamilyPassStatus {
  if (passState === 'COLLECTED') {
    return 'COLLECTED';
  }
  if (passState === 'CANCELLED' || campaignState === 'CANCELLED') {
    return 'CANCELLED';
  }
  if (campaignState === 'CLOSED') {
    return 'ENDED';
  }
  if (campaignState !== 'PUBLISHED') {
    return 'UNAVAILABLE';
  }

  const startsAtMs = Date.parse(pickupWindow.startsAt);
  const endsAtMs = Date.parse(pickupWindow.endsAt);

  if (nowUtcMs < startsAtMs) {
    return 'UPCOMING';
  }
  if (nowUtcMs < endsAtMs) {
    return 'OPEN';
  }
  return 'ENDED';
}
