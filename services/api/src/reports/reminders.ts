import { createHash } from 'node:crypto';
import {
  DomainError,
  assertStaffAuthorized,
  reviewState,
  schoolDate,
  reminderKind,
  type Alert,
  type Inbox,
  type StaffAssignment,
} from '@poshanpass/domain';
import type { PoshanPassRepository } from '../repos/types.js';
import { readSchoolHistory } from './followUps.js';

function thresholds() {
  const escalationDays = Number(process.env['ESCALATION_DAYS'] ?? 3);
  const urgentDays = Number(process.env['URGENT_DAYS'] ?? 7);
  if (
    !Number.isSafeInteger(escalationDays) ||
    !Number.isSafeInteger(urgentDays) ||
    escalationDays < 1 ||
    urgentDays <= escalationDays
  )
    throw new Error('Invalid escalation thresholds');
  return { escalationDays, urgentDays };
}

async function evaluateSchool(
  repo: PoshanPassRepository,
  schoolId: string,
  now: number,
  districtId?: string,
) {
  const school = await repo.getSchool(schoolId);
  if (!school || school.schoolId !== schoolId || (districtId && school.districtId !== districtId))
    throw new DomainError('FORBIDDEN', 'School monitoring unavailable.');
  const times = new Map<string, string>();
  const report = await readSchoolHistory(repo, school, now, undefined, times);
  const records = new Map((await repo.listReviews(schoolId)).map((r) => [r.studentId, r]));
  const day = schoolDate(now);
  const { escalationDays, urgentDays } = thresholds();
  const alerts: Alert[] = [];
  let open = 0;
  for (const row of report.items) {
    const saved = records.get(row.studentId);
    const ids = row.history.map((h) => h.campaignId);
    const { review, newCampaignIds } = reviewState(saved, ids, '', day, times);
    if (review.status === 'REVIEWED') continue;
    open++;
    const dueDate = review.dueDate!;
    const daysLate = (Date.parse(day) - Date.parse(dueDate)) / 86400000;
    const kind = reminderKind(
      daysLate,
      review.status === 'NEW' || newCampaignIds.length > 0,
      escalationDays,
      urgentDays,
    );
    if (!kind) continue;
    const id = createHash('sha256')
      .update(JSON.stringify([schoolId, row.studentId, day, kind, review.version, ids]))
      .digest('hex');
    alerts.push({
      id,
      studentId: row.studentId,
      studentRef: row.studentRef,
      repeat: row.isRepeat,
      day,
      dueDate,
      kind,
      daysLate: Math.max(0, daysLate),
      at: new Date(now).toISOString(),
      reviewVersion: review.version,
    });
  }
  alerts.sort((a, b) => b.daysLate - a.daysLate || Number(b.repeat) - Number(a.repeat));
  return {
    alerts,
    summary: {
      schoolId,
      name: school.displayName,
      open,
      overdue: alerts.filter((a) => a.daysLate > 0).length,
      escalated: alerts.filter((a) => a.daysLate >= escalationDays).length,
      urgent: alerts.filter((a) => a.kind === 'URGENT').length,
    },
  };
}

export async function runReminders(repo: PoshanPassRepository, schoolIds: string[], now: number) {
  let created = 0;
  const failures: string[] = [];
  for (const id of new Set(schoolIds)) {
    try {
      const { alerts } = await evaluateSchool(repo, id, now);
      for (let i = 0; i < alerts.length; i += 8) {
        const results = await Promise.all(
          alerts.slice(i, i + 8).map((alert) => repo.recordAlert(id, alert)),
        );
        created += results.filter(Boolean).length;
      }
    } catch {
      failures.push(id);
    }
  }
  if (failures.length)
    throw new Error(
      'Reminder checks failed for ' + failures.length + ' school(s). Retry this run.',
    );
  return { created };
}

export async function getInbox(
  repo: PoshanPassRepository,
  staff: StaffAssignment,
  now: number,
): Promise<Inbox> {
  assertStaffAuthorized(staff, 'follow-ups:summary', {
    schoolId: staff.schoolId,
    districtId: staff.districtId,
  });
  const coordinator = staff.role === 'COORDINATOR';
  const schools = new Set([staff.schoolId, ...(coordinator ? [] : (staff.monitorSchoolIds ?? []))]);
  const inbox: Inbox = { schools: [], alerts: [], history: [], ...thresholds() };
  for (const id of schools) {
    const { alerts, summary } = await evaluateSchool(repo, id, now, staff.districtId);
    inbox.schools.push(summary);
    if (coordinator) {
      inbox.alerts = alerts;
      inbox.history = (await repo.listAlerts(id)).sort((a, b) => b.at.localeCompare(a.at));
    }
  }
  inbox.schools.sort(
    (a, b) => b.urgent - a.urgent || b.escalated - a.escalated || b.overdue - a.overdue,
  );
  return inbox;
}
