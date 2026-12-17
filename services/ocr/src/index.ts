import type { SQSEvent, SQSBatchResponse } from 'aws-lambda';

/**
 * Baseline SQS handler for asynchronous Amazon Textract completion notifications.
 * Full job-page retrieval and extraction rules are implemented in Phase 4.
 */
export async function ocrResultsHandler(event: SQSEvent): Promise<SQSBatchResponse> {
  const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];

  for (const record of event.Records) {
    if (!record.messageId) {
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
}
