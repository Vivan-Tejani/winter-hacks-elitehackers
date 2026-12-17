import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { seedFixturesIntoRepository } from '../seed.js';

function getTableNameFromArgsOrEnv(): string {
  const idx = process.argv.indexOf('--table');
  const argTable = idx >= 0 ? process.argv[idx + 1] : undefined;
  const tableName = argTable ?? process.env['TABLE_NAME'];
  if (!tableName) {
    throw new Error('Provide DynamoDB table name via TABLE_NAME env var or --table <name>');
  }
  return tableName;
}

const tableName = getTableNameFromArgsOrEnv();
const repo = new DynamoPoshanPassRepository(tableName);
await seedFixturesIntoRepository(repo);
console.log(`Seeded PoshanPass synthetic fixtures into DynamoDB table "${tableName}".`);
