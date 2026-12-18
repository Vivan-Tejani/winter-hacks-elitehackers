import type { SNSEvent } from 'aws-lambda';
import { SecretsManagerTokenSecret } from '../adapters/awsAdapters.js';
import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { awsSender, recordDelivery } from '../sms/aws.js';
import { runSms } from '../sms/receipts.js';

const table = process.env['TABLE_NAME'];
if (!table) throw new Error('Missing SMS table.');
const store = new DynamoPoshanPassRepository(table).sms;

export async function handler(event: SNSEvent | { source: string }) {
  if ('Records' in event) {
    for (const { Sns } of event.Records) {
      if (!process.env['SMS_TOPIC'] || Sns.TopicArn !== process.env['SMS_TOPIC']) continue;
      await recordDelivery(store, JSON.parse(Sns.Message));
    }
    return;
  }
  const arn = process.env['SMS_KEY_ARN'];
  if (!arn || event.source !== 'poshanpass.receipt-sms') return;
  await runSms(store, { mode: 'live', key: new SecretsManagerTokenSecret(arn) },
    Date.now(), awsSender(process.env));
}
