import { z } from 'zod';

/**
 * Shared API error envelope defined in the build guide (Section 3).
 */
export const ApiErrorIssueSchema = z.object({
  field: z.string().optional(),
  message: z.string(),
});

export const ApiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
  issues: z.array(ApiErrorIssueSchema).optional(),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;

/**
 * Supported campaign lifecycle states (Section 2).
 */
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

/**
 * Supported school eligibility bands (PRD Scope & Build Guide Section 2).
 */
export const STUDENT_BANDS = ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'] as const;

export const StudentBandSchema = z.enum(STUDENT_BANDS);
export type StudentBand = z.infer<typeof StudentBandSchema>;

export const MAX_CAMPAIGN_PASSES = 80;
export const MAX_CAMPAIGN_DAYS = 14;
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
