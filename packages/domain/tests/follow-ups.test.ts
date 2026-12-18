import { describe, expect, it } from 'vitest';
import {
  MissedPickupReportSchema,
  summarizeMissedPickups,
  type MissedPickupWindow,
} from '../src/index.js';

const schoolId = 'school-1';
const nowMs = Date.parse('2026-12-18T00:00:00Z');
const january: MissedPickupWindow = {
  schoolId,
  campaignId: 'jan',
  pickupWindow: {
    startsAt: '2026-01-05T04:30:00Z',
    endsAt: '2026-01-05T09:30:00Z',
    timezone: 'Asia/Kolkata',
  },
  approvedWorkingDates: ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09'],
  students: [
    { studentId: '1', studentRef: 'V-01', grainGrams: 500 },
    { studentId: '2', studentRef: 'V-02', grainGrams: 500 },
  ],
};
const december: MissedPickupWindow = {
  schoolId,
  campaignId: 'dec',
  pickupWindow: {
    startsAt: '2026-12-10T04:30:00Z',
    endsAt: '2026-12-10T09:30:00Z',
    timezone: 'Asia/Kolkata',
  },
  approvedWorkingDates: ['2026-12-10', '2026-12-12'],
  students: [
    { studentId: '1', studentRef: 'VI-01', grainGrams: 300 },
    { studentId: '3', studentRef: 'V-02', grainGrams: 200 },
  ],
};

describe('missed pickup aggregation', () => {
  it('joins by stable ID across grade changes, keeps distinct IDs apart and counts windows once', () => {
    const between: MissedPickupWindow = {
      schoolId,
      campaignId: 'other',
      pickupWindow: {
        startsAt: '2026-01-15T04:30:00Z',
        endsAt: '2026-01-15T09:30:00Z',
        timezone: 'Asia/Kolkata',
      },
      approvedWorkingDates: ['2026-01-15'],
      students: [],
    };
    const otherSchool = { ...december, schoolId: 'school-2', campaignId: 'foreign' };
    const windows = [december, between, otherSchool, january, january];
    const report = summarizeMissedPickups({ schoolId, nowMs, windows });
    expect(MissedPickupReportSchema.parse(report)).toEqual(report);
    expect(report.summary).toEqual({
      closedCampaigns: 3,
      awaitingClosureCount: 0,
      totalAffectedStudents: 3,
      totalMissedPickups: 4,
      repeatMissStudents: 1,
      totalUncollectedGrams: 1500,
    });
    expect(report.items.map((row) => row.studentId)).toEqual(['1', '3', '2']);
    expect(report.items[0]).toMatchObject({
      studentRef: 'VI-01',
      missedCount: 2,
      uncollectedGrams: 800,
      lastMissedAt: december.pickupWindow.endsAt,
      isRepeat: true,
      priority: 'HIGH',
      history: [
        { campaignId: 'jan', grainGrams: 500, approvedWorkingDates: january.approvedWorkingDates },
        { campaignId: 'dec', grainGrams: 300, approvedWorkingDates: december.approvedWorkingDates },
      ],
    });
    expect(report.items[1]).toMatchObject({ missedCount: 1, priority: 'NORMAL', isRepeat: false });
    expect(summarizeMissedPickups({ schoolId, nowMs, windows: windows.toReversed() })).toEqual(
      report,
    );
  });

  it('rejects duplicate rows for a student within a single pickup window', () => {
    const duplicate = { ...january, students: [...january.students, january.students[0]!] };
    expect(() => summarizeMissedPickups({ schoolId, nowMs, windows: [duplicate] })).toThrow(
      /Duplicate student/,
    );
  });

  it('allows a higher priority threshold without changing historical counts', () => {
    const report = summarizeMissedPickups({
      schoolId,
      nowMs,
      windows: [january, december],
      highPriorityMisses: 3,
    });
    expect(report.items[0]).toMatchObject({ isRepeat: true, priority: 'NORMAL' });
    for (const highPriorityMisses of [1, 2.5, NaN]) {
      expect(() =>
        summarizeMissedPickups({ schoolId, nowMs, windows: [], highPriorityMisses }),
      ).toThrow(/at least two/);
    }
  });

  it('distinguishes no history from a closed campaign without misses', () => {
    const none = summarizeMissedPickups({ schoolId, nowMs, windows: [] });
    expect(none.summary.closedCampaigns).toBe(0);
    const allCollected = summarizeMissedPickups({
      schoolId,
      nowMs,
      windows: [{ ...january, students: [] }],
    });
    expect(allCollected.items).toEqual([]);
    expect(allCollected.summary).toEqual({ ...none.summary, closedCampaigns: 1 });
  });
});
