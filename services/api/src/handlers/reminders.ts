import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { runReminders } from '../reports/reminders.js';

export async function handler() {
  const table = process.env['TABLE_NAME'];
  const ids = (process.env['REMINDER_SCHOOLS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!table || !ids.length) throw new Error('Reminder school configuration is missing.');
  const result = await runReminders(new DynamoPoshanPassRepository(table), ids, Date.now());
  console.info('Reminder run complete', result);
  return result;
}
