import { z } from 'zod';

/**
 * Shared API error envelope defined in the build guide (Section 3).
 */
export const ApiErrorIssueSchema = z.object({
  field: z.string().optional(),
  message: z.string(),
});

export type ApiErrorIssue = z.infer<typeof ApiErrorIssueSchema>;

export const ApiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
  issues: z.array(ApiErrorIssueSchema).optional(),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;

export const ERROR_CODES = {
  VALIDATION_ERROR: { status: 400 },
  INVALID_DATE: { status: 400 },
  SNAPSHOT_TOO_LARGE: { status: 400 },
  UNAUTHORIZED: { status: 401 },
  FORBIDDEN: { status: 403 },
  INSUFFICIENT_AUTHORITY: { status: 403 },
  NOT_FOUND: { status: 404 },
  PASS_UNAVAILABLE: { status: 404 },
  STALE_VERSION: { status: 409 },
  INSUFFICIENT_STOCK: { status: 409 },
  INCONSISTENT_HISTORY: { status: 409 },
  INVALID_STATE_TRANSITION: { status: 409 },
  DATE_OVERLAP_CONFLICT: { status: 409 },
  ALREADY_COLLECTED: { status: 409 },
  PICKUP_WINDOW_CLOSED: { status: 409 },
  RATE_LIMITED: { status: 429 },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly issues: ApiErrorIssue[] | undefined;

  constructor(code: ErrorCode, message: string, issues?: ApiErrorIssue[]) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.statusCode = ERROR_CODES[code].status;
    this.issues = issues;
  }
}

export function toApiError(error: unknown, requestId: string): { statusCode: number; body: ApiError } {
  if (error instanceof DomainError) {
    return {
      statusCode: error.statusCode,
      body: {
        code: error.code,
        message: error.message,
        requestId,
        ...(error.issues && error.issues.length > 0 ? { issues: error.issues } : {}),
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
      requestId,
    },
  };
}
