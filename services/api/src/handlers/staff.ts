import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { createStaffHttpHandler } from '../routes/router.js';

const tableName = process.env['TABLE_NAME'];
if (!tableName) {
  throw new Error('TABLE_NAME environment variable is required');
}

const repo = new DynamoPoshanPassRepository(tableName);
export const handler = createStaffHttpHandler({ repo, localAuthMode: false });
