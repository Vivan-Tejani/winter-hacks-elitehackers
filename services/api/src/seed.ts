import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PolicyVersionSchema,
  RosterEntrySchema,
  SchoolSchema,
  StaffAssignmentSchema,
} from '@poshanpass/domain';
import type { PoshanPassRepository } from './repos/types.js';

function readJsonFixture<T>(fixturesDir: string, filename: string): T {
  return JSON.parse(readFileSync(resolve(fixturesDir, filename), 'utf8')) as T;
}

/**
 * Seeds synthetic school, 3 scoped staff assignments, 8 roster entries, and v1 policy
 * from the repository fixtures directory.
 */
export async function seedFixturesIntoRepository(
  repo: PoshanPassRepository,
  fixturesDir: string = resolve(import.meta.dirname, '../../../fixtures'),
): Promise<void> {
  const school = SchoolSchema.parse(readJsonFixture(fixturesDir, 'school.json'));
  await repo.upsertSchool(school);

  const staffList = readJsonFixture<unknown[]>(fixturesDir, 'staff-users.json').map((item) =>
    StaffAssignmentSchema.parse(item),
  );
  for (const staff of staffList) {
    await repo.upsertStaffAssignment(staff);
  }

  const roster = readJsonFixture<unknown[]>(fixturesDir, 'roster.json').map((item) =>
    RosterEntrySchema.parse(item),
  );
  for (const entry of roster) {
    await repo.upsertRosterEntry(school.schoolId, entry);
  }

  const policy = PolicyVersionSchema.parse(readJsonFixture(fixturesDir, 'policy-v1.json'));
  await repo.upsertPolicy(policy);
}
