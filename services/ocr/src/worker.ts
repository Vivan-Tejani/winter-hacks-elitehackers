import {
  TextractClient,
  GetDocumentTextDetectionCommand,
  type Block,
} from '@aws-sdk/client-textract';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { z } from 'zod';
import { extractNoticeSuggestions, type NoticeOcrSuggestions } from './extract.js';

const TextractCompletionNotificationSchema = z.object({
  JobId: z.string().min(1),
  Status: z.enum(['SUCCEEDED', 'FAILED', 'PARTIAL_SUCCESS']),
  JobTag: z.string().min(1),
});

export interface OcrAttemptRecord {
  attemptId: string;
  schoolId: string;
  noticeId: string;
  jobId?: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  errorCode?: string;
  updatedAt: string;
}

export interface NoticeOcrStore {
  getAttemptByTag(jobTag: string): Promise<{
    attempt: OcrAttemptRecord;
    noticeStatus: string;
    currentAttemptId: string;
  } | null>;
  saveOcrResult(params: {
    schoolId: string;
    noticeId: string;
    attemptId: string;
    jobId: string;
    status: 'SUCCEEDED' | 'FAILED';
    suggestions?: NoticeOcrSuggestions;
    errorCode?: string;
    nowUtc: string;
  }): Promise<'APPLIED' | 'IGNORED_STALE_OR_CONFIRMED'>;
}

export interface TextractPageReader {
  readAllLines(jobId: string): Promise<string[]>;
}

export class AwsTextractPageReader implements TextractPageReader {
  constructor(private readonly client: TextractClient = new TextractClient({})) {}

  async readAllLines(jobId: string): Promise<string[]> {
    const lines: string[] = [];
    let nextToken: string | undefined;

    do {
      const res = await this.client.send(
        new GetDocumentTextDetectionCommand({
          JobId: jobId,
          ...(nextToken ? { NextToken: nextToken } : {}),
        }),
      );
      for (const block of (res.Blocks ?? []) as Block[]) {
        if (block.BlockType === 'LINE' && typeof block.Text === 'string') {
          lines.push(block.Text);
        }
      }
      nextToken = res.NextToken;
    } while (nextToken);

    return lines;
  }
}

export function parseJobTag(jobTag: string): {
  schoolId: string;
  noticeId: string;
  attemptId: string;
} | null {
  const parts = jobTag.split('|');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return null;
  }
  return { schoolId: parts[0], noticeId: parts[1], attemptId: parts[2] };
}

export class DynamoNoticeOcrStore implements NoticeOcrStore {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client: DynamoDBClient = new DynamoDBClient({}),
  ) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async getAttemptByTag(jobTag: string) {
    const parsed = parseJobTag(jobTag);
    if (!parsed) {
      return null;
    }
    const [noticeRes, attemptRes] = await Promise.all([
      this.doc.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { PK: `SCHOOL#${parsed.schoolId}`, SK: `NOTICE#${parsed.noticeId}` },
          ConsistentRead: true,
        }),
      ),
      this.doc.send(
        new GetCommand({
          TableName: this.tableName,
          Key: {
            PK: `SCHOOL#${parsed.schoolId}`,
            SK: `OCR_ATTEMPT#${parsed.noticeId}#${parsed.attemptId}`,
          },
          ConsistentRead: true,
        }),
      ),
    ]);

    if (!noticeRes.Item || !attemptRes.Item) {
      return null;
    }

    return {
      attempt: attemptRes.Item['data'] as OcrAttemptRecord,
      noticeStatus: String((noticeRes.Item['data'] as { status?: string })?.status ?? ''),
      currentAttemptId: String(noticeRes.Item['currentAttemptId'] ?? ''),
    };
  }

  async saveOcrResult(params: {
    schoolId: string;
    noticeId: string;
    attemptId: string;
    jobId: string;
    status: 'SUCCEEDED' | 'FAILED';
    suggestions?: NoticeOcrSuggestions;
    errorCode?: string;
    nowUtc: string;
  }): Promise<'APPLIED' | 'IGNORED_STALE_OR_CONFIRMED'> {
    const nextNoticeStatus = params.status === 'SUCCEEDED' ? 'OCR_READY' : 'OCR_FAILED';

    try {
      await this.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tableName,
                Key: {
                  PK: `SCHOOL#${params.schoolId}`,
                  SK: `OCR_ATTEMPT#${params.noticeId}#${params.attemptId}`,
                },
                UpdateExpression:
                  'SET #data.#status = :status, #data.jobId = :jobId, #data.updatedAt = :now' +
                  (params.errorCode ? ', #data.errorCode = :err' : ''),
                ConditionExpression: 'attribute_exists(PK) AND #data.#status = :pending',
                ExpressionAttributeNames: {
                  '#data': 'data',
                  '#status': 'status',
                },
                ExpressionAttributeValues: {
                  ':status': params.status,
                  ':jobId': params.jobId,
                  ':now': params.nowUtc,
                  ':pending': 'PENDING',
                  ...(params.errorCode ? { ':err': params.errorCode } : {}),
                },
              },
            },
            {
              Update: {
                TableName: this.tableName,
                Key: {
                  PK: `SCHOOL#${params.schoolId}`,
                  SK: `NOTICE#${params.noticeId}`,
                },
                UpdateExpression:
                  'SET #data.#status = :noticeStatus, #data.updatedAt = :now' +
                  (params.suggestions ? ', #data.suggestions = :suggestions' : ''),
                ConditionExpression:
                  'currentAttemptId = :attemptId AND #data.#status <> :confirmed',
                ExpressionAttributeNames: {
                  '#data': 'data',
                  '#status': 'status',
                },
                ExpressionAttributeValues: {
                  ':noticeStatus': nextNoticeStatus,
                  ':now': params.nowUtc,
                  ':attemptId': params.attemptId,
                  ':confirmed': 'CONFIRMED',
                  ...(params.suggestions ? { ':suggestions': params.suggestions } : {}),
                },
              },
            },
          ],
        }),
      );
      return 'APPLIED';
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'TransactionCanceledException') {
        return 'IGNORED_STALE_OR_CONFIRMED';
      }
      throw err;
    }
  }
}

function unwrapNotificationPayload(rawBody: string): unknown {
  const parsed = JSON.parse(rawBody) as Record<string, unknown>;
  if (typeof parsed['Message'] === 'string') {
    return JSON.parse(parsed['Message']) as unknown;
  }
  return parsed;
}

export interface OcrWorkerDeps {
  store: NoticeOcrStore;
  textract: TextractPageReader;
  now?: () => string;
}

/**
 * Processes Textract SNS->SQS completion records idempotently.
 * Never logs raw document text and never overwrites a CONFIRMED notice.
 */
export function createOcrResultsHandler(deps: OcrWorkerDeps) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];

    for (const record of event.Records) {
      try {
        const payload = TextractCompletionNotificationSchema.parse(
          unwrapNotificationPayload(record.body),
        );

        const found = await deps.store.getAttemptByTag(payload.JobTag);
        if (!found) {
          // Unknown job tag — nothing to update; avoid poison-pill retry loops on foreign messages
          continue;
        }

        const { attempt, noticeStatus, currentAttemptId } = found;

        // Do not overwrite confirmed notices or non-current attempts, and handle duplicate callbacks idempotently
        if (
          noticeStatus === 'CONFIRMED' ||
          currentAttemptId !== attempt.attemptId ||
          attempt.status !== 'PENDING'
        ) {
          continue;
        }

        const nowUtc = (deps.now ?? (() => new Date().toISOString()))();

        if (payload.Status === 'FAILED') {
          await deps.store.saveOcrResult({
            schoolId: attempt.schoolId,
            noticeId: attempt.noticeId,
            attemptId: attempt.attemptId,
            jobId: payload.JobId,
            status: 'FAILED',
            errorCode: 'TEXTRACT_JOB_FAILED',
            nowUtc,
          });
          continue;
        }

        const lines = await deps.textract.readAllLines(payload.JobId);
        const suggestions = extractNoticeSuggestions(lines);

        await deps.store.saveOcrResult({
          schoolId: attempt.schoolId,
          noticeId: attempt.noticeId,
          attemptId: attempt.attemptId,
          jobId: payload.JobId,
          status: 'SUCCEEDED',
          suggestions,
          nowUtc,
        });
      } catch (err) {
        console.error('OCR completion processing error', {
          messageId: record.messageId,
          errorName: (err as Error)?.name ?? 'Error',
        });
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures };
  };
}
