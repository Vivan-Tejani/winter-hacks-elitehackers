import { AwsTextractStarter, S3DocumentStorage } from '../adapters/awsAdapters.js';
import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { createStaffHttpHandler } from '../routes/router.js';

const tableName = process.env['TABLE_NAME'];
const documentsBucket = process.env['DOCUMENTS_BUCKET'];
const topicArn = process.env['TEXTRACT_TOPIC_ARN'];
const roleArn = process.env['TEXTRACT_ROLE_ARN'];

if (!tableName || !documentsBucket || !topicArn || !roleArn) {
  throw new Error(
    'Missing required Lambda environment variables (TABLE_NAME, DOCUMENTS_BUCKET, TEXTRACT_TOPIC_ARN, TEXTRACT_ROLE_ARN)',
  );
}

const repo = new DynamoPoshanPassRepository(tableName);
const storage = new S3DocumentStorage(documentsBucket);
const textractStarter = new AwsTextractStarter(documentsBucket, topicArn, roleArn);

export const handler = createStaffHttpHandler({
  repo,
  storage,
  textractStarter,
  localAuthMode: false,
});
