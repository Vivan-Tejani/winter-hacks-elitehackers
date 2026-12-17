import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import {
  AwsTextractPageReader,
  createOcrResultsHandler,
  DynamoNoticeOcrStore,
} from './worker.js';

export * from './extract.js';
export * from './worker.js';

let cachedHandler: ((event: SQSEvent) => Promise<SQSBatchResponse>) | null = null;

export async function ocrResultsHandler(event: SQSEvent): Promise<SQSBatchResponse> {
  if (!cachedHandler) {
    const tableName = process.env['TABLE_NAME'];
    if (!tableName) {
      throw new Error('TABLE_NAME environment variable is required');
    }
    cachedHandler = createOcrResultsHandler({
      store: new DynamoNoticeOcrStore(tableName),
      textract: new AwsTextractPageReader(),
    });
  }
  return cachedHandler(event);
}
