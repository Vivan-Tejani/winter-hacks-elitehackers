import { z } from 'zod';
import { IsoCalendarDateSchema } from './dates.js';
import { DomainError } from './errors.js';

export const STUDENT_BANDS = ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'] as const;
export const StudentBandSchema = z.enum(STUDENT_BANDS);
export type StudentBand = z.infer<typeof StudentBandSchema>;

export const ELIGIBLE_GRADES = [
  'BAL_VATIKA',
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
] as const;

export const EXCLUDED_GRADES = ['IX', 'X', 'XI', 'XII'] as const;

export const ALL_GRADES = [...ELIGIBLE_GRADES, ...EXCLUDED_GRADES] as const;

export const EligibleGradeSchema = z.enum(ELIGIBLE_GRADES);
export type EligibleGrade = z.infer<typeof EligibleGradeSchema>;

export const AllGradeSchema = z.enum(ALL_GRADES);
export type StudentGrade = z.infer<typeof AllGradeSchema>;

export const SCHOOL_TYPES = ['PRIMARY', 'UPPER_PRIMARY', 'COMPOSITE'] as const;
export const SchoolTypeSchema = z.enum(SCHOOL_TYPES);
export type SchoolType = z.infer<typeof SchoolTypeSchema>;

export const MATERIAL_COST_TYPES = ['NONE', 'SAMPLE_REFERENCE', 'APPROVED'] as const;
export const MaterialCostTypeSchema = z.enum(MATERIAL_COST_TYPES);
export type MaterialCostType = z.infer<typeof MaterialCostTypeSchema>;

const GRADE_TO_BAND: Record<StudentGrade, StudentBand | null> = {
  BAL_VATIKA: 'BAL_VATIKA',
  I: 'PRIMARY',
  II: 'PRIMARY',
  III: 'PRIMARY',
  IV: 'PRIMARY',
  V: 'PRIMARY',
  VI: 'UPPER_PRIMARY',
  VII: 'UPPER_PRIMARY',
  VIII: 'UPPER_PRIMARY',
  IX: null,
  X: null,
  XI: null,
  XII: null,
};

export function gradeToBand(grade: StudentGrade): StudentBand | null {
  return GRADE_TO_BAND[grade];
}

export const BandRateSchema = z.object({
  gramsPerDay: z.number().int().positive().max(1000),
  paisePerDay: z.number().int().nonnegative().max(100_000).nullable(),
});

export type BandRate = z.infer<typeof BandRateSchema>;

export const RatesByBandSchema = z.object({
  BAL_VATIKA: BandRateSchema.optional(),
  PRIMARY: BandRateSchema.optional(),
  UPPER_PRIMARY: BandRateSchema.optional(),
});

export type RatesByBand = z.infer<typeof RatesByBandSchema>;

export const PolicyVersionSchema = z
  .object({
    policyId: z.string().min(1),
    jurisdiction: z.string().min(1),
    version: z.number().int().positive(),
    sourceReference: z.string().min(1),
    sourceAnnotation: z.string().min(1),
    effectiveFrom: IsoCalendarDateSchema,
    effectiveTo: IsoCalendarDateSchema,
    permittedSchoolTypes: z.array(SchoolTypeSchema).min(1),
    permittedBands: z.array(StudentBandSchema).min(1),
    ratesByBand: RatesByBandSchema,
    materialCostType: MaterialCostTypeSchema,
    isDemo: z.boolean(),
  })
  .superRefine((policy, ctx) => {
    if (policy.effectiveFrom > policy.effectiveTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['effectiveTo'],
        message: 'effectiveTo must be on or after effectiveFrom',
      });
    }
    for (const band of policy.permittedBands) {
      if (!policy.ratesByBand[band]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ratesByBand', band],
          message: `Missing rate definition for permitted band ${band}`,
        });
      }
    }
    if (policy.materialCostType === 'NONE') {
      for (const band of policy.permittedBands) {
        const rate = policy.ratesByBand[band];
        if (rate && rate.paisePerDay !== null) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['ratesByBand', band, 'paisePerDay'],
            message: 'paisePerDay must be null when materialCostType is NONE',
          });
        }
      }
    }
  });

export type PolicyVersion = z.infer<typeof PolicyVersionSchema>;

export function validatePolicyOrThrow(input: unknown): PolicyVersion {
  const result = PolicyVersionSchema.safeParse(input);
  if (!result.success) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'Policy validation failed',
      result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}
