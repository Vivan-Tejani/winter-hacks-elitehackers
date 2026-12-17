import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isDateInRange,
  isValidIsoCalendarDate,
  normalizeDevanagariDigitsAndSpaces,
  normalizeExplicitDates,
  parseNoticeDateCandidates,
} from '../src/index.js';

describe('dates and notice date extraction', () => {
  it('validates real ISO calendar dates and rejects non-existent dates', () => {
    expect(isValidIsoCalendarDate('2026-01-19')).toBe(true);
    expect(isValidIsoCalendarDate('2024-02-29')).toBe(true); // leap year
    expect(isValidIsoCalendarDate('2026-02-29')).toBe(false); // non-leap year
    expect(isValidIsoCalendarDate('2026-04-31')).toBe(false);
    expect(isValidIsoCalendarDate('2026-13-01')).toBe(false);
    expect(isValidIsoCalendarDate('19-01-2026')).toBe(false);
  });

  it('normalizes explicit working dates without stripping weekends', () => {
    // 2026-01-24 is a Saturday; if explicitly selected, it must be preserved
    expect(normalizeExplicitDates(['2026-01-24', '2026-01-19', '2026-01-19'])).toEqual([
      '2026-01-19',
      '2026-01-24',
    ]);
    expect(() => normalizeExplicitDates(['2026-02-30'])).toThrow(/Invalid calendar date/);
  });

  it('checks inclusive date ranges', () => {
    expect(isDateInRange('2026-01-19', '2026-01-01', '2026-03-31')).toBe(true);
    expect(isDateInRange('2026-04-01', '2026-01-01', '2026-03-31')).toBe(false);
  });

  it('normalizes Devanagari digits and parses bilingual fixture notice', () => {
    expect(normalizeDevanagariDigitsAndSpaces('१९  जनवरी   २०२६')).toBe('19 जनवरी 2026');

    const fixtureText = readFileSync(
      resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-en-hi.txt'),
      'utf8',
    );
    const result = parseNoticeDateCandidates(fixtureText);
    expect(result.requiresManualReview).toBe(false);
    const isoDates = new Set(result.candidates.map((c) => c.isoDate).filter(Boolean));
    expect(isoDates).toEqual(new Set(['2026-01-19', '2026-01-20', '2026-01-21']));
  });

  it('flags ambiguous numeric dates and open-ended wording for manual review', () => {
    const ambiguous = parseNoticeDateCandidates(
      'Closed from 01/02/2026 until further notice. Reopening on 19/01/2026 is invalid/mixed.',
    );
    expect(ambiguous.requiresManualReview).toBe(true);
    expect(ambiguous.candidates.some((c) => c.ambiguous && c.excerpt === '01/02/2026')).toBe(true);
    expect(
      ambiguous.candidates.some((c) => c.ambiguous && c.excerpt.toLowerCase() === 'until further notice'),
    ).toBe(true);
    expect(ambiguous.candidates.some((c) => !c.ambiguous && c.isoDate === '2026-01-19')).toBe(true);

    const hindiOpen = parseNoticeDateCandidates('अग्रिम आदेश तक विद्यालय बंद रहेगा।');
    expect(hindiOpen.requiresManualReview).toBe(true);
  });
});
