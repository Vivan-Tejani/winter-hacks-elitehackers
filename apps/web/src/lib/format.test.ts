import { describe, expect, it } from 'vitest';
import { formatDateSpan, formatGrams, formatSchoolDates } from './format.js';

describe('display formatting', () => {
  it('shows kilograms only from 1000 g', () => {
    expect(formatGrams(300)).toBe('300 g');
    expect(formatGrams(2550)).toBe('2.55 kg');
    expect(formatGrams(1000)).toBe('1 kg');
    expect(formatGrams(1001)).toBe('1.001 kg');
    expect(formatGrams(300, 'hi')).toBe('300 ग्राम');
  });

  it('shortens date spans within a month', () => {
    expect(formatDateSpan(['2026-01-21', '2026-01-19'])).toBe('19–21 January 2026');
    expect(formatDateSpan(['2026-01-19'])).toBe('19 January 2026');
    expect(formatDateSpan(['2026-01-30', '2026-02-02'])).toBe('30 January 2026 – 2 February 2026');
  });

  it('lists only approved days across gaps and year boundaries', () => {
    expect(formatSchoolDates(['2027-01-04', '2026-12-31', '2026-12-28'])).toBe(
      '28, 31 December 2026 · 4 January 2027',
    );
    expect(formatSchoolDates(['2026-01-05'])).toBe('5 January 2026');
  });
});
