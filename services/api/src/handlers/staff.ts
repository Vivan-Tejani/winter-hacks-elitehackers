import {
  AwsTextractStarter,
  S3DocumentStorage,
  SecretsManagerTokenSecret,
} from '../adapters/awsAdapters.js';
import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { createStaffHttpHandler } from '../routes/router.js';

const tableName = process.env['TABLE_NAME'];
const documentsBucket = process.env['DOCUMENTS_BUCKET'];
const topicArn = process.env['TEXTRACT_TOPIC_ARN'];
const roleArn = process.env['TEXTRACT_ROLE_ARN'];
const tokenSecretArn = process.env['TOKEN_SECRET_ARN'];

if (!tableName || !documentsBucket || !topicArn || !roleArn || !tokenSecretArn) {
  throw new Error(
    'Missing required Lambda environment variables (TABLE_NAME, DOCUMENTS_BUCKET, TEXTRACT_TOPIC_ARN, TEXTRACT_ROLE_ARN, TOKEN_SECRET_ARN)',
  );
}

const repo = new DynamoPoshanPassRepository(tableName);
const storage = new S3DocumentStorage(documentsBucket);
const textractStarter = new AwsTextractStarter(documentsBucket, topicArn, roleArn, undefined, {
  repo,
  modelId: process.env['BEDROCK_OCR_MODEL_ID'] ?? 'apac.amazon.nova-lite-v1:0',
});
const tokenSecret = new SecretsManagerTokenSecret(tokenSecretArn);

const smsKey = process.env['SMS_KEY_ARN'];

export const handler = createStaffHttpHandler({
  ...(smsKey ? { sms: { mode: 'live', key: new SecretsManagerTokenSecret(smsKey) } } : {}),
  repo,
  storage,
  textractStarter,
  tokenSecret,
  localAuthMode: false,
});
