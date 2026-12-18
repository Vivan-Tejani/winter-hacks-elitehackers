import type { StaffRole } from '@poshanpass/domain';
import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { SAMPLE_SCHOOL_DIR, seedFixturesIntoRepository } from '../seed.js';

function getSetting(flag: string, envName: string, description: string): string {
  const idx = process.argv.indexOf(flag);
  const value = (idx >= 0 ? process.argv[idx + 1] : undefined) ?? process.env[envName];
  if (!value || value.startsWith('--')) {
    throw new Error(`Provide ${description} via ${envName} env var or ${flag} <value>`);
  }
  return value;
}

const tableName = getSetting('--table', 'TABLE_NAME', 'the DynamoDB table name');

// Cognito generates each user's sub, so the fixture placeholders can never sign in.
const staffSubs: Record<StaffRole, string> = {
  COORDINATOR: getSetting('--coordinator-sub', 'COORDINATOR_SUB', "the coordinator's Cognito sub"),
  APPROVER: getSetting('--approver-sub', 'APPROVER_SUB', "the approver's Cognito sub"),
  OPERATOR: getSetting('--operator-sub', 'OPERATOR_SUB', "the operator's Cognito sub"),
};
if (new Set(Object.values(staffSubs)).size !== 3) {
  throw new Error('Each staff role needs its own Cognito user: the three subs must be different.');
}

const repo = new DynamoPoshanPassRepository(tableName);
await seedFixturesIntoRepository(repo, SAMPLE_SCHOOL_DIR, staffSubs);
console.log(`Seeded the PoshanPass sample school into DynamoDB table "${tableName}".`);
