import { describe, expect, it } from 'vitest';
import { istInputToUtc, isWinter, utcToIstInput } from './ist.js';

describe('IST input conversion', () => {
  it('knows winter months by the date in India', () => {
    expect(isWinter('2026-12-19T03:30:00Z')).toBe(true);
    expect(isWinter('2026-10-31T19:00:00Z')).toBe(true);
    expect(isWinter('2027-02-28T19:00:00Z')).toBe(false);
  });

  it('converts both ways, including across midnight', () => {
    expect(utcToIstInput('2026-12-19T03:30:00Z')).toBe('2026-12-19T09:00');
    expect(istInputToUtc('2026-12-19T09:00')).toBe('2026-12-19T03:30:00Z');
    expect(utcToIstInput('2026-12-18T20:00:00Z')).toBe('2026-12-19T01:30');
    expect(istInputToUtc('2026-12-19T01:30')).toBe('2026-12-18T20:00:00Z');
  });
});
