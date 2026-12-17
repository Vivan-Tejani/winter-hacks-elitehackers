import { describe, expect, it } from 'vitest';
import {
  ApiErrorSchema,
  CAMPAIGN_STATES,
  DEFAULT_TIMEZONE,
  MAX_CAMPAIGN_DAYS,
  MAX_CAMPAIGN_PASSES,
  STUDENT_BANDS,
} from '../src/index.js';

describe('@poshanpass/domain baseline', () => {
  it('exposes the expected v1 campaign limits and timezone', () => {
    expect(MAX_CAMPAIGN_PASSES).toBe(80);
    expect(MAX_CAMPAIGN_DAYS).toBe(14);
    expect(DEFAULT_TIMEZONE).toBe('Asia/Kolkata');
  });

  it('includes all required campaign states and student bands', () => {
    expect(CAMPAIGN_STATES).toEqual([
      'DRAFT',
      'IN_REVIEW',
      'APPROVED',
      'PUBLISHED',
      'CLOSED',
      'CANCELLED',
    ]);
    expect(STUDENT_BANDS).toEqual(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY']);
  });

  it('validates the shared API error envelope', () => {
    const parsed = ApiErrorSchema.parse({
      code: 'VALIDATION_ERROR',
      message: 'Invalid payload',
      requestId: 'req-123',
      issues: [{ field: 'dates', message: 'Required' }],
    });
    expect(parsed.code).toBe('VALIDATION_ERROR');
  });
});
