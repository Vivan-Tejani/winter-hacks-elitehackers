import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PolicyVersionSchema,
  RosterEntrySchema,
  SchoolSchema,
  StaffAssignmentSchema,
  type StaffRole,
} from '@poshanpass/domain';
import type { PoshanPassRepository } from './repos/types.js';

function readJsonFixture<T>(fixturesDir: string, filename: string): T {
  return JSON.parse(readFileSync(resolve(fixturesDir, filename), 'utf8')) as T;
}

/** The sample school used by the app; the default directory is the small set used by tests. */
export const SAMPLE_SCHOOL_DIR = resolve(import.meta.dirname, '../../../fixtures/chandanpur');

/**
 * Seeds a made-up school, 3 scoped staff assignments, its roster, and v1 policy
 * from a fixtures directory. Pass `staffSubs` to replace the placeholder staff IDs
 * with real Cognito `sub` values.
 */
export async function seedFixturesIntoRepository(
  repo: PoshanPassRepository,
  fixturesDir: string = resolve(import.meta.dirname, '../../../fixtures'),
  staffSubs: Partial<Record<StaffRole, string>> = {},
): Promise<void> {
  const school = SchoolSchema.parse(readJsonFixture(fixturesDir, 'school.json'));
  await repo.upsertSchool(school);
  for (const site of school.pickupSites) {
    await repo.receiveStock(school.schoolId, site.siteId, {
      requestId: 'initial-synthetic-stock', grams: 100_000,
      reference: 'Opening stock (synthetic fixture)', actorSub: 'fixture-seed',
      receivedAt: '2026-01-01T00:00:00.000Z',
    });
  }

  const staffList = readJsonFixture<unknown[]>(fixturesDir, 'staff-users.json').map((item) =>
    StaffAssignmentSchema.parse(item),
  );
  for (const staff of staffList) {
    await repo.upsertStaffAssignment({
      ...staff,
      cognitoSub: staffSubs[staff.role] ?? staff.cognitoSub,
    });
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
