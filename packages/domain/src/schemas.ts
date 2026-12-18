import { z } from 'zod';
import { DEFAULT_TIMEZONE, IsoCalendarDateSchema, UtcTimestampSchema } from './dates.js';
import { AllGradeSchema, EligibleGradeSchema, SchoolTypeSchema, StudentBandSchema } from './policy.js';

export const MAX_CAMPAIGN_PASSES = 80;
export const MAX_CAMPAIGN_DAYS = 14;
export const MAX_SNAPSHOT_BYTES = 350_000;

export const CAMPAIGN_STATES = [
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'PUBLISHED',
  'CLOSED',
  'CANCELLED',
] as const;

export const CampaignStateSchema = z.enum(CAMPAIGN_STATES);
export type CampaignState = z.infer<typeof CampaignStateSchema>;

export const STAFF_ROLES = ['COORDINATOR', 'APPROVER', 'OPERATOR'] as const;
export const StaffRoleSchema = z.enum(STAFF_ROLES);
export type StaffRole = z.infer<typeof StaffRoleSchema>;

export const StaffAssignmentSchema = z.object({
  cognitoSub: z.string().min(1),
  role: StaffRoleSchema,
  districtId: z.string().min(1),
  schoolId: z.string().min(1),
  pickupSiteId: z.string().min(1).optional(),
  monitorSchoolIds: z.array(z.string().min(1)).optional(),
  displayRoleLabel: z.string().min(1),
  active: z.boolean(),
});

export type StaffAssignment = z.infer<typeof StaffAssignmentSchema>;

export const PickupSiteSchema = z.object({
  siteId: z.string().min(1),
  label: z.string().min(1),
  labelHi: z.string().min(1).optional(),
  instructions: z.string().min(1),
  instructionsHi: z.string().min(1).optional(),
});

export type PickupSite = z.infer<typeof PickupSiteSchema>;

export const SchoolSchema = z.object({
  schoolId: z.string().min(1),
  districtId: z.string().min(1),
  displayName: z.string().min(1),
  schoolType: SchoolTypeSchema,
  permittedBands: z.array(StudentBandSchema).min(1),
  pickupSites: z.array(PickupSiteSchema).min(1),
});

export type School = z.infer<typeof SchoolSchema>;

export const RosterEntrySchema = z.object({
  studentId: z.string().min(1),
  studentRef: z.string().min(1),
  grade: AllGradeSchema,
  active: z.boolean(),
});

export type RosterEntry = z.infer<typeof RosterEntrySchema>;

export const CLOSURE_CAUSES = ['COLD_WAVE', 'DENSE_FOG', 'WINTER_BREAK', 'OTHER'] as const;
export const ClosureCauseSchema = z.enum(CLOSURE_CAUSES);
export type ClosureCause = z.infer<typeof ClosureCauseSchema>;

export const NoticeRecordSchema = z.object({
  noticeId: z.string().min(1),
  schoolId: z.string().min(1),
  fileId: z.string().min(1),
  s3VersionId: z.string().min(1),
  status: z.enum(['PENDING_OCR', 'OCR_READY', 'OCR_FAILED', 'CONFIRMED']),
  issuer: z.string().min(1),
  orderReference: z.string().min(1),
  confirmedDates: z.array(IsoCalendarDateSchema),
  coveredBands: z.array(StudentBandSchema),
  closureCause: ClosureCauseSchema.optional(),
  updatedAt: UtcTimestampSchema,
  confirmedAt: UtcTimestampSchema.optional(),
  confirmedBySub: z.string().min(1).optional(),
});

export type NoticeRecord = z.infer<typeof NoticeRecordSchema>;

export const ApprovalOrderSchema = z.object({
  approvalId: z.string().min(1),
  districtId: z.string().min(1),
  schoolId: z.string().min(1),
  fileId: z.string().min(1),
  s3VersionId: z.string().min(1),
  status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']),
  issuer: z.string().min(1),
  orderReference: z.string().min(1),
  approvedDates: z.array(IsoCalendarDateSchema).min(1),
  approvedBands: z.array(StudentBandSchema).min(1),
  verifiedAt: UtcTimestampSchema.optional(),
  verifiedBySub: z.string().min(1).optional(),
});

export type ApprovalOrder = z.infer<typeof ApprovalOrderSchema>;

export const PickupWindowSchema = z
  .object({
    startsAt: UtcTimestampSchema,
    endsAt: UtcTimestampSchema,
    timezone: z.literal(DEFAULT_TIMEZONE),
  })
  .superRefine((window, ctx) => {
    if (Date.parse(window.startsAt) >= Date.parse(window.endsAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'Pickup window endsAt must be after startsAt',
      });
    }
  });

export type PickupWindow = z.infer<typeof PickupWindowSchema>;

export const FrozenAllocationSchema = z.object({
  studentId: z.string().min(1),
  studentRef: z.string().min(1),
  grade: EligibleGradeSchema,
  band: StudentBandSchema,
  grainGrams: z.number().int().positive(),
  materialCostPaise: z.number().int().nonnegative().nullable(),
});

export type FrozenAllocation = z.infer<typeof FrozenAllocationSchema>;

export const BandSummarySchema = z.object({
  band: StudentBandSchema,
  studentCount: z.number().int().nonnegative(),
  grainGrams: z.number().int().nonnegative(),
  materialCostPaise: z.number().int().nonnegative().nullable(),
});

export type BandSummary = z.infer<typeof BandSummarySchema>;

export const CampaignSnapshotSchema = z.object({
  policyId: z.string().min(1),
  policyVersion: z.number().int().positive(),
  noticeId: z.string().min(1),
  noticeFileId: z.string().min(1),
  noticeUpdatedAt: UtcTimestampSchema,
  closureCause: ClosureCauseSchema.optional(),
  approvalId: z.string().min(1),
  approvalFileId: z.string().min(1),
  approvedWorkingDates: z.array(IsoCalendarDateSchema).min(1).max(MAX_CAMPAIGN_DAYS),
  approvedBands: z.array(StudentBandSchema).min(1),
  allocations: z.array(FrozenAllocationSchema).min(1).max(MAX_CAMPAIGN_PASSES),
  bandSummaries: z.array(BandSummarySchema),
  totalStudents: z.number().int().positive().max(MAX_CAMPAIGN_PASSES),
  totalPlannedGrainGrams: z.number().int().positive(),
  totalPlannedMaterialCostPaise: z.number().int().nonnegative().nullable(),
});

export type CampaignSnapshot = z.infer<typeof CampaignSnapshotSchema>;

export const CampaignSchema = z.object({
  campaignId: z.string().min(1),
  schoolId: z.string().min(1),
  districtId: z.string().min(1),
  state: CampaignStateSchema,
  version: z.number().int().positive(),
  pickupSite: PickupSiteSchema,
  pickupWindow: PickupWindowSchema,
  snapshot: CampaignSnapshotSchema.optional(),
  submittedBySub: z.string().min(1).optional(),
  submittedAt: UtcTimestampSchema.optional(),
  approvedBySub: z.string().min(1).optional(),
  approvedAt: UtcTimestampSchema.optional(),
  publishedAt: UtcTimestampSchema.optional(),
  stockBacked: z.boolean().optional(),
  cancelledAt: UtcTimestampSchema.optional(),
  cancelledBySub: z.string().min(1).optional(),
  cancelReason: z.string().min(1).optional(),
  closedAt: UtcTimestampSchema.optional(),
  closedBySub: z.string().min(1).optional(),
  issuedCount: z.number().int().nonnegative().default(0),
  collectedCount: z.number().int().nonnegative().default(0),
  collectedGrainGrams: z.number().int().nonnegative().default(0),
});

export type Campaign = z.infer<typeof CampaignSchema>;

export const PASS_STATES = ['ISSUED', 'COLLECTED', 'CANCELLED'] as const;
export const PassStateSchema = z.enum(PASS_STATES);
export type PassState = z.infer<typeof PassStateSchema>;

export const FAMILY_PASS_STATUSES = [
  'UPCOMING',
  'OPEN',
  'COLLECTED',
  'ENDED',
  'CANCELLED',
  'UNAVAILABLE',
] as const;
export const FamilyPassStatusSchema = z.enum(FAMILY_PASS_STATUSES);
export type FamilyPassStatus = z.infer<typeof FamilyPassStatusSchema>;

export const PassReceiptSchema = z.object({
  receiptId: z.string().min(1),
  collectedAt: UtcTimestampSchema,
  collectedBySub: z.string().min(1),
  grainGrams: z.number().int().positive(),
});

export type PassReceipt = z.infer<typeof PassReceiptSchema>;

export const PassRecordSchema = z.object({
  campaignId: z.string().min(1),
  codeDigest: z.string().min(1),
  studentId: z.string().min(1),
  studentRef: z.string().min(1),
  grade: EligibleGradeSchema,
  band: StudentBandSchema,
  grainGrams: z.number().int().positive(),
  materialCostPaise: z.number().int().nonnegative().nullable(),
  state: PassStateSchema,
  derivationCounter: z.number().int().nonnegative(),
  receipt: PassReceiptSchema.optional(),
});

export type PassRecord = z.infer<typeof PassRecordSchema>;
