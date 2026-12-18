import { describe, expect, it } from 'vitest';
import { formatPickupWindow } from '../src/index.js';

const pickup = (startsAt: string, endsAt: string) =>
  ({ startsAt, endsAt, timezone: 'Asia/Kolkata' }) as const;

describe('formatPickupWindow', () => {
  it('uses Hindi parts of the day, with no English am or pm', () => {
    const window = pickup('2026-12-19T03:30:00Z', '2026-12-19T07:30:00Z');
    expect(formatPickupWindow(window, 'en')).toBe('19 December 2026, 9:00 am to 1:00 pm');
    expect(formatPickupWindow(window, 'hi')).toBe('19 दिसंबर 2026, सुबह 9 से दोपहर 1 बजे तक');
  });

  it('shows minutes when needed, and the end date when pickup runs past midnight', () => {
    const window = pickup('2026-12-19T12:15:00Z', '2026-12-19T19:00:00Z');
    expect(formatPickupWindow(window, 'en')).toBe(
      '19 December 2026, 5:45 pm to 20 December 2026, 12:30 am',
    );
    expect(formatPickupWindow(window, 'hi')).toBe(
      '19 दिसंबर 2026, शाम 5:45 बजे से 20 दिसंबर 2026, रात 12:30 बजे तक',
    );
  });
});
