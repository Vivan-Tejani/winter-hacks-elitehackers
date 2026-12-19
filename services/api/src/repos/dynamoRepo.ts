import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  ApprovalOrderSchema,
  CampaignSchema,
  DomainError,
  AlertSchema, RecoverySchema, type Alert, type Recovery,
  ReviewEventSchema,
  ReviewRecordSchema,
  type ReviewEvent,
  type ReviewRecord,
  PassRecordSchema,
  PolicyVersionSchema,
  RosterEntrySchema,
  SchoolSchema,
  StaffAssignmentSchema,
  type ApprovalOrder,
  type Campaign,
  type PassReceipt,
  type PassRecord,
  type PolicyVersion,
  type RosterEntry,
  type School,
  type StaffAssignment,
} from '@poshanpass/domain';
import type { NoticeOcrSuggestions, OcrAttemptRecord } from '@poshanpass/ocr';
import { Keys } from '../db/keys.js';
import type {
  AuditRecord,
  CampaignPage,
  PickupRequestRecord,
  PoshanPassRepository,
  RedeemPassResult,
  StoredFileRecord,
  StoredNoticeRecord,
} from './types.js';

import { DynamoSmsStore, enqueue } from '../sms/store.js';
import type { ReceiptJob } from '../sms/receipts.js';
import { assertSameReceipt, emptyStock, insufficientStock, stockDelta, type StockBalance, type StockMovement, type StockReceipt } from './stock.js';

type TransactionItems = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>;

function conditionalFailure(error: unknown, index: number): boolean {
  const failure = error as { name?: string; CancellationReasons?: { Code?: string }[] };
  return failure.name === 'TransactionCanceledException' &&
    failure.CancellationReasons?.[index]?.Code === 'ConditionalCheckFailed';
}

function encodeCursor(key: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Invalid cursor object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }
}

/**
 * Single-table DynamoDB repository implementation (AWS SDK v3 DocumentClient).
 */
export class DynamoPoshanPassRepository implements PoshanPassRepository {
  readonly sms: DynamoSmsStore;
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client: DynamoDBClient = new DynamoDBClient({}),
  ) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
    this.sms = new DynamoSmsStore(tableName, this.doc);
  }

  async getStock(schoolId: string, siteId: string): Promise<StockBalance> {
    const { Item } = await this.doc.send(new GetCommand({
      TableName: this.tableName, Key: Keys.stock(schoolId, siteId), ConsistentRead: true,
    }));
    return Item ? {
      availableGrams: Item['availableGrams'] as number,
      reservedGrams: Item['reservedGrams'] as number,
      distributedGrams: Item['distributedGrams'] as number,
    } : { ...emptyStock };
  }

  async receiveStock(schoolId: string, siteId: string, receipt: StockReceipt): Promise<void> {
    const key = Keys.stockReceipt(schoolId, siteId, receipt.reference.toUpperCase());
    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.tableName, Item: { ...key, entityType: 'STOCK_RECEIPT', data: receipt },
          ConditionExpression: 'attribute_not_exists(PK)' } },
        ...this.stockItems({ schoolId, siteId, kind: 'receive', grams: receipt.grams }),
      ] }));
    } catch (error) {
      if (!conditionalFailure(error, 0)) throw error;
      const { Item } = await this.doc.send(new GetCommand({ TableName: this.tableName, Key: key, ConsistentRead: true }));
      if (!Item) throw error;
      assertSameReceipt(Item['data'] as StockReceipt, receipt);
    }
  }

  private stockItems(movement?: StockMovement): TransactionItems {
    if (!movement) return [];
    const delta = stockDelta(movement);
    const minimum = delta.availableGrams < 0 ? 'availableGrams' : delta.reservedGrams < 0 ? 'reservedGrams' : undefined;
    return [{ Update: {
      TableName: this.tableName,
      Key: Keys.stock(movement.schoolId, movement.siteId),
      UpdateExpression: 'ADD availableGrams :available, reservedGrams :reserved, distributedGrams :distributed',
      ...(minimum ? { ConditionExpression: `${minimum} >= :minimum` } : {}),
      ExpressionAttributeValues: {
        ':available': delta.availableGrams, ':reserved': delta.reservedGrams,
        ':distributed': delta.distributedGrams,
        ...(minimum ? { ':minimum': movement.grams } : {}),
      },
    } }];
  }

  private async stockFailure(movement: StockMovement): Promise<never> {
    const balance = await this.getStock(movement.schoolId, movement.siteId);
    if (movement.kind === 'reserve') throw insufficientStock(movement.grams, balance.availableGrams);
    throw new DomainError('INCONSISTENT_HISTORY', 'Recorded stock reservation is missing.');
  }

  async getStaffAssignment(cognitoSub: string): Promise<StaffAssignment | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.staffProfile(cognitoSub),
        ConsistentRead: true,
      }),
    );
    if (!res.Item) return null;
    return StaffAssignmentSchema.parse(res.Item['data']);
  }

  async upsertStaffAssignment(staff: StaffAssignment): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.staffProfile(staff.cognitoSub),
          entityType: 'STAFF_ASSIGNMENT',
          data: staff,
        },
      }),
    );
  }

  private async schoolItems(prefix: { PK: string; SK: string }) {
    let cursor: Record<string, unknown> | undefined;
    const items: unknown[] = [];
    do {
      const page = await this.doc.send(new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': prefix.PK, ':prefix': prefix.SK },
        ConsistentRead: true,
        ExclusiveStartKey: cursor,
      }));
      for (const item of page.Items ?? []) items.push(item['data']);
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return items;
  }

  async recordAlert(schoolId: string, alert: Alert) {
    return this.writeIntervention(new TransactWriteCommand({ TransactItems: [
      { ConditionCheck: {
        TableName: this.tableName, Key: Keys.review(schoolId, alert.studentId),
        ...(alert.reviewVersion === 0 ? { ConditionExpression: 'attribute_not_exists(PK)' } : {
          ConditionExpression: '#d.#v = :v', ExpressionAttributeNames: { '#d': 'data', '#v': 'version' },
          ExpressionAttributeValues: { ':v': alert.reviewVersion },
        }),
      }},
      { Put: { TableName: this.tableName, ConditionExpression: 'attribute_not_exists(PK)',
        Item: { ...Keys.intervention(schoolId, 'ALERT', alert.id), entityType: 'ALERT', data: alert },
      }},
    ] }));
  }

  async listAlerts(schoolId: string) {
    const items = await this.schoolItems(Keys.intervention(schoolId, 'ALERT'));
    return items.map(item => AlertSchema.parse(item));
  }

  async listRecoveries(schoolId: string) {
    const items = await this.schoolItems(Keys.intervention(schoolId, 'RECOVERY'));
    return items.map(item => RecoverySchema.parse(item));
  }

  async getRecovery(schoolId: string, id: string) {
    const { Item } = await this.doc.send(new GetCommand({
      TableName: this.tableName, Key: Keys.intervention(schoolId, 'RECOVERY', id), ConsistentRead: true,
    }));
    return Item ? RecoverySchema.parse(Item['data']) : undefined;
  }

  private async writeIntervention(command: TransactWriteCommand, stock?: StockMovement) {
    try {
      await this.doc.send(command);
      return true;
    } catch (error) {
      if (stock && !conditionalFailure(error, 0) && conditionalFailure(error, 2)) return this.stockFailure(stock);
      const failure = error as {name?: string; CancellationReasons?: {Code?: string}[]};
      if (failure.name === 'TransactionCanceledException' &&
          failure.CancellationReasons?.some(reason => reason.Code === 'ConditionalCheckFailed')) return false;
      throw error;
    }
  }

  async saveRecovery(row: Recovery, stock?: StockMovement, sms?: ReceiptJob) {
    const { schoolId, id, version } = row;
    const eventId = id + '#' + String(version).padStart(16, '0');
    return this.writeIntervention(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.tableName,
        Item: { ...Keys.intervention(schoolId, 'RECOVERY', id), entityType: 'RECOVERY', data: row },
        ...(version === 1 ? { ConditionExpression: 'attribute_not_exists(PK)' } : {
          ConditionExpression: '#d.#v = :v AND #d.#s <> :done',
          ExpressionAttributeNames: { '#d': 'data', '#v': 'version', '#s': 'status' },
          ExpressionAttributeValues: { ':v': version - 1, ':done': 'COLLECTED' },
        }),
      }},
      { Put: { TableName: this.tableName, ConditionExpression: 'attribute_not_exists(PK)',
        Item: { ...Keys.intervention(schoolId, 'RECOVERY_EVENT', eventId), entityType: 'RECOVERY_EVENT', data: row },
      }},
      ...this.stockItems(stock),
      ...enqueue(this.tableName, sms),
    ] }), stock);
  }

  async listReviews(schoolId: string) {
    const items = await this.schoolItems(Keys.review(schoolId, ''));
    return items.map(item => ReviewRecordSchema.parse(item));
  }

  async listReviewEvents(schoolId: string, studentId: string) {
    const items = await this.schoolItems(Keys.reviewEvent(schoolId, studentId));
    return items.map(item => ReviewEventSchema.parse(item));
  }

  async getReview(schoolId: string, studentId: string) {
    const { Item } = await this.doc.send(new GetCommand({
      TableName: this.tableName, Key: Keys.review(schoolId, studentId), ConsistentRead: true,
    }));
    return Item ? ReviewRecordSchema.parse(Item['data']) : undefined;
  }

  async getReviewEvent(schoolId: string, studentId: string, version: number) {
    const { Item } = await this.doc.send(new GetCommand({
      TableName: this.tableName, Key: Keys.reviewEvent(schoolId, studentId, version), ConsistentRead: true,
    }));
    return Item ? ReviewEventSchema.parse(Item['data']) : undefined;
  }

  async saveReview(schoolId: string, record: ReviewRecord, event: ReviewEvent) {
    const { studentId, version } = record;
    try {
      await this.doc.send(new TransactWriteCommand({
        TransactItems: [
          { Put: {
            TableName: this.tableName,
            Item: { ...Keys.review(schoolId, studentId), entityType: 'FOLLOWUP', data: record },
            ...(version === 1 ? { ConditionExpression: 'attribute_not_exists(PK)' } : {
              ConditionExpression: '#data.#version = :expected',
              ExpressionAttributeNames: { '#data': 'data', '#version': 'version' },
              ExpressionAttributeValues: { ':expected': version - 1 },
            }),
          } },
          { Put: {
            TableName: this.tableName,
            Item: { ...Keys.reviewEvent(schoolId, studentId, version), entityType: 'FOLLOWUP_EVENT', data: event },
            ConditionExpression: 'attribute_not_exists(PK)',
          } },
        ],
      }));
      return true;
    } catch (error) {
      const failure = error as {name?: string; CancellationReasons?: {Code?: string}[]};
      if (failure.name === 'TransactionCanceledException' &&
          failure.CancellationReasons?.some(reason => reason.Code === 'ConditionalCheckFailed')) return false;
      throw error;
    }
  }

  async getSchool(schoolId: string): Promise<School | null> {
    const res = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: Keys.schoolProfile(schoolId) }),
    );
    if (!res.Item) return null;
    return SchoolSchema.parse(res.Item['data']);
  }

  async upsertSchool(school: School): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: { ...Keys.schoolProfile(school.schoolId), entityType: 'SCHOOL', data: school },
      }),
    );
  }

  async listRoster(schoolId: string): Promise<RosterEntry[]> {
    const items: RosterEntry[] = [];
    let lastEvaluatedKey: Record<string, unknown> | undefined;

    do {
      const res = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': `SCHOOL#${schoolId}`, ':prefix': 'STUDENT#' },
          ExclusiveStartKey: lastEvaluatedKey,
        }),
      );
      for (const item of res.Items ?? []) {
        items.push(RosterEntrySchema.parse(item['data']));
      }
      lastEvaluatedKey = res.LastEvaluatedKey;
    } while (lastEvaluatedKey);

    return items;
  }

  async upsertRosterEntry(schoolId: string, entry: RosterEntry): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.rosterEntry(schoolId, entry.studentId),
          entityType: 'ROSTER_ENTRY',
          data: entry,
        },
      }),
    );
  }

  async getPolicy(jurisdiction: string, version: number): Promise<PolicyVersion | null> {
    const res = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: Keys.policy(jurisdiction, version) }),
    );
    if (!res.Item) return null;
    return PolicyVersionSchema.parse(res.Item['data']);
  }

  async upsertPolicy(policy: PolicyVersion): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.policy(policy.jurisdiction, policy.version),
          entityType: 'POLICY',
          data: policy,
        },
      }),
    );
  }

  async createFile(file: StoredFileRecord): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.file(file.schoolId, file.fileId),
          entityType: 'FILE',
          data: file,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }

  async getFile(schoolId: string, fileId: string): Promise<StoredFileRecord | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.file(schoolId, fileId),
        ConsistentRead: true,
      }),
    );
    return res.Item ? (res.Item['data'] as StoredFileRecord) : null;
  }

  async completeFile(file: StoredFileRecord): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        ...(file.purpose === 'RECOVERY_ORDER' ? {
          ConditionExpression: '#data.#status = :uploading',
          ExpressionAttributeNames: { '#data': 'data', '#status': 'status' },
          ExpressionAttributeValues: { ':uploading': 'UPLOADING' },
        } : {}),
        Item: {
          ...Keys.file(file.schoolId, file.fileId),
          entityType: 'FILE',
          data: file,
        },
      }),
    );
  }

  async saveNoticeAndAttempt(notice: StoredNoticeRecord, attempt?: OcrAttemptRecord): Promise<void> {
    const items: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']> = [
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.notice(notice.schoolId, notice.noticeId),
            entityType: 'NOTICE',
            currentAttemptId: notice.currentAttemptId ?? '',
            data: notice,
          },
        },
      },
    ];

    if (attempt) {
      items.push({
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.ocrAttempt(attempt.schoolId, attempt.noticeId, attempt.attemptId),
            entityType: 'OCR_ATTEMPT',
            data: attempt,
          },
        },
      });
      items.push({
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.ocrJobTag(attempt.attemptId),
            entityType: 'OCR_JOB_REF',
            schoolId: attempt.schoolId,
            noticeId: attempt.noticeId,
          },
        },
      });
    }

    await this.doc.send(new TransactWriteCommand({ TransactItems: items }));
  }

  async getNotice(schoolId: string, noticeId: string): Promise<StoredNoticeRecord | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.notice(schoolId, noticeId),
        ConsistentRead: true,
      }),
    );
    return res.Item ? (res.Item['data'] as StoredNoticeRecord) : null;
  }

  async listNoticesBySchool(schoolId: string): Promise<StoredNoticeRecord[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': `SCHOOL#${schoolId}`, ':prefix': 'NOTICE#' },
      }),
    );
    return (res.Items ?? []).map((item) => item['data'] as StoredNoticeRecord);
  }

  async getOcrAttempt(
    schoolId: string,
    noticeId: string,
    attemptId: string,
  ): Promise<OcrAttemptRecord | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.ocrAttempt(schoolId, noticeId, attemptId),
        ConsistentRead: true,
      }),
    );
    return res.Item ? (res.Item['data'] as OcrAttemptRecord) : null;
  }

  async applyOcrResult(params: {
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
                Key: Keys.ocrAttempt(params.schoolId, params.noticeId, params.attemptId),
                UpdateExpression:
                  'SET #data.#status = :status, #data.jobId = :jobId, #data.updatedAt = :now' +
                  (params.errorCode ? ', #data.errorCode = :err' : ''),
                ConditionExpression: 'attribute_exists(PK) AND #data.#status = :pending',
                ExpressionAttributeNames: { '#data': 'data', '#status': 'status' },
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
                Key: Keys.notice(params.schoolId, params.noticeId),
                UpdateExpression:
                  'SET #data.#status = :noticeStatus, #data.updatedAt = :now' +
                  (params.suggestions ? ', #data.suggestions = :suggestions' : ''),
                ConditionExpression:
                  'currentAttemptId = :attemptId AND #data.#status <> :confirmed',
                ExpressionAttributeNames: { '#data': 'data', '#status': 'status' },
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
      if ((err as { name?: string })?.name === 'TransactionCanceledException') {
        return 'IGNORED_STALE_OR_CONFIRMED';
      }
      throw err;
    }
  }

  async saveApprovalOrder(approval: ApprovalOrder): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.approvalOrder(approval.schoolId, approval.approvalId),
          entityType: 'APPROVAL_ORDER',
          data: approval,
        },
      }),
    );
  }

  async getApprovalOrder(schoolId: string, approvalId: string): Promise<ApprovalOrder | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.approvalOrder(schoolId, approvalId),
        ConsistentRead: true,
      }),
    );
    return res.Item ? ApprovalOrderSchema.parse(res.Item['data']) : null;
  }

  async listApprovalsBySchool(schoolId: string): Promise<ApprovalOrder[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': `SCHOOL#${schoolId}`, ':prefix': 'APPROVAL#' },
      }),
    );
    return (res.Items ?? []).map((item) => ApprovalOrderSchema.parse(item['data']));
  }

  async listCampaignsBySchool(
    schoolId: string,
    options: { limit?: number; cursor?: string | null } = {},
  ): Promise<CampaignPage> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :gsi1pk',
        ExpressionAttributeValues: { ':gsi1pk': `SCHOOL#${schoolId}#CAMPAIGNS` },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: options.cursor ? decodeCursor(options.cursor) : undefined,
      }),
    );

    return {
      items: (res.Items ?? []).map((item) => CampaignSchema.parse(item['data'])),
      nextCursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : null,
    };
  }

  async getCampaign(campaignId: string): Promise<Campaign | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.campaignMeta(campaignId),
        ConsistentRead: true,
      }),
    );
    return res.Item ? CampaignSchema.parse(res.Item['data']) : null;
  }

  async saveCampaign(campaign: Campaign, createdAtIso: string = new Date().toISOString()): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.campaignMeta(campaign.campaignId),
          ...Keys.campaignSchoolIndex(campaign.schoolId, createdAtIso, campaign.campaignId),
          entityType: 'CAMPAIGN',
          createdAtIso,
          data: campaign,
        },
      }),
    );
  }

  async updateDraftCampaign(params: { campaign: Campaign; expectedVersion: number }): Promise<void> {
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: Keys.campaignMeta(params.campaign.campaignId),
          UpdateExpression: 'SET #data = :campaign',
          ConditionExpression:
            'attribute_exists(PK) AND #data.#state = :draft AND #data.#ver = :expectedVersion',
          ExpressionAttributeNames: { '#data': 'data', '#state': 'state', '#ver': 'version' },
          ExpressionAttributeValues: {
            ':campaign': params.campaign,
            ':draft': 'DRAFT',
            ':expectedVersion': params.expectedVersion,
          },
        }),
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'ConditionalCheckFailedException') {
        throw new DomainError('STALE_VERSION', 'The draft changed. Reload it and try again.');
      }
      throw err;
    }
  }

  async approveCampaignWithDateReservations(params: {
    campaign: Campaign;
    expectedVersion: number;
    datesToReserve: readonly string[];
    audit: AuditRecord;
  }): Promise<void> {
    const transactItems: NonNullable<
      ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
    > = [
      {
        Update: {
          TableName: this.tableName,
          Key: Keys.campaignMeta(params.campaign.campaignId),
          UpdateExpression: 'SET #data = :campaign',
          ConditionExpression: 'attribute_exists(PK) AND #data.#ver = :expectedVersion',
          ExpressionAttributeNames: { '#data': 'data', '#ver': 'version' },
          ExpressionAttributeValues: {
            ':campaign': params.campaign,
            ':expectedVersion': params.expectedVersion,
          },
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.audit(params.campaign.campaignId, params.audit.timestamp, params.audit.auditId),
            entityType: 'AUDIT',
            data: params.audit,
          },
        },
      },
      ...params.datesToReserve.map((date) => ({
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.schoolDateReservation(params.campaign.schoolId, date),
            entityType: 'DATE_RESERVATION',
            campaignId: params.campaign.campaignId,
          },
          ConditionExpression: 'attribute_not_exists(PK) OR campaignId = :cid',
          ExpressionAttributeValues: { ':cid': params.campaign.campaignId },
        },
      })),
    ];

    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (err) {
      if ((err as { name?: string })?.name === 'TransactionCanceledException') {
        const reasons = (err as { CancellationReasons?: Array<{ Code?: string }> })
          ?.CancellationReasons;
        const dateConflict = reasons?.slice(2).some((r) => r.Code === 'ConditionalCheckFailed');
        if (dateConflict) {
          throw new DomainError(
            'DATE_OVERLAP_CONFLICT',
            'One or more covered dates are already reserved by another approved campaign.',
          );
        }
        throw new DomainError('STALE_VERSION', 'Campaign version mismatch during approval.');
      }
      throw err;
    }
  }

  async transitionCampaignWithAudit(params: {
    campaign: Campaign;
    expectedVersion: number;
    audit: AuditRecord;
    datesToRelease?: readonly string[];
    stock?: StockMovement;
  }): Promise<void> {
    const transactItems: NonNullable<
      ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
    > = [
      {
        Update: {
          TableName: this.tableName,
          Key: Keys.campaignMeta(params.campaign.campaignId),
          UpdateExpression: 'SET #data = :campaign',
          // Pickups change collectedCount without bumping the version, so check both.
          // Otherwise this write would overwrite a pickup recorded since the campaign was read.
          ConditionExpression:
            'attribute_exists(PK) AND #data.#ver = :expectedVersion AND #data.collectedCount = :collectedCount',
          ExpressionAttributeNames: { '#data': 'data', '#ver': 'version' },
          ExpressionAttributeValues: {
            ':campaign': params.campaign,
            ':expectedVersion': params.expectedVersion,
            ':collectedCount': params.campaign.collectedCount,
          },
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.audit(params.campaign.campaignId, params.audit.timestamp, params.audit.auditId),
            entityType: 'AUDIT',
            data: params.audit,
          },
        },
      },
      ...(params.datesToRelease ?? []).map((date) => ({
        Delete: {
          TableName: this.tableName,
          Key: Keys.schoolDateReservation(params.campaign.schoolId, date),
          ConditionExpression: 'campaignId = :cid',
          ExpressionAttributeValues: { ':cid': params.campaign.campaignId },
        },
      })),
      ...this.stockItems(params.stock),
    ];

    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (err) {
      if ((err as { name?: string })?.name === 'TransactionCanceledException') {
        if (params.stock && !conditionalFailure(err, 0) && conditionalFailure(err, transactItems.length - 1)) return this.stockFailure(params.stock);
        throw new DomainError('STALE_VERSION', 'The campaign changed or a pickup was just recorded. Reload and try again.');
      }
      throw err;
    }
  }

  async publishCampaignWithPasses(params: {
    campaign: Campaign;
    expectedVersion: number;
    passes: readonly PassRecord[];
    stock?: StockMovement;
    audit: AuditRecord;
  }): Promise<{ campaign: Campaign; idempotentReplay: boolean }> {
    const transactItems: NonNullable<
      ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
    > = [
      {
        Update: {
          TableName: this.tableName,
          Key: Keys.campaignMeta(params.campaign.campaignId),
          UpdateExpression: 'SET #data = :campaign',
          ConditionExpression:
            'attribute_exists(PK) AND #data.#state = :approved AND #data.#ver = :expectedVersion',
          ExpressionAttributeNames: {
            '#data': 'data',
            '#state': 'state',
            '#ver': 'version',
          },
          ExpressionAttributeValues: {
            ':campaign': params.campaign,
            ':approved': 'APPROVED',
            ':expectedVersion': params.expectedVersion,
          },
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.audit(params.campaign.campaignId, params.audit.timestamp, params.audit.auditId),
            entityType: 'AUDIT',
            data: params.audit,
          },
        },
      },
      ...params.passes.map((pass) => ({
        Put: {
          TableName: this.tableName,
          Item: {
            ...Keys.pass(pass.campaignId, pass.codeDigest),
            entityType: 'PASS',
            data: pass,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      })),
      ...this.stockItems(params.stock),
    ];

    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems: transactItems }));
      return { campaign: params.campaign, idempotentReplay: false };
    } catch (err) {
      if ((err as { name?: string })?.name === 'TransactionCanceledException') {
        const current = await this.getCampaign(params.campaign.campaignId);
        if (
          current &&
          current.state === 'PUBLISHED' &&
          current.snapshot?.noticeId === params.campaign.snapshot?.noticeId &&
          current.snapshot?.approvalId === params.campaign.snapshot?.approvalId
        ) {
          return { campaign: current, idempotentReplay: true };
        }
        if (params.stock && !conditionalFailure(err, 0) && conditionalFailure(err, transactItems.length - 1)) return this.stockFailure(params.stock);
        throw new DomainError('STALE_VERSION', 'Campaign state or version changed before publish.');
      }
      throw err;
    }
  }

  async listCampaignPasses(campaignId: string): Promise<PassRecord[]> {
    const items: PassRecord[] = [];
    let lastEvaluatedKey: Record<string, unknown> | undefined;

    do {
      const res = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': `CAMPAIGN#${campaignId}`,
            ':prefix': 'PASS#',
          },
          ConsistentRead: true,
          ExclusiveStartKey: lastEvaluatedKey,
        }),
      );
      for (const item of res.Items ?? []) {
        items.push(PassRecordSchema.parse(item['data']));
      }
      lastEvaluatedKey = res.LastEvaluatedKey;
    } while (lastEvaluatedKey);

    return items.sort((a, b) => a.studentId.localeCompare(b.studentId));
  }

  async getPassByDigest(campaignId: string, codeDigest: string): Promise<PassRecord | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.pass(campaignId, codeDigest),
        ConsistentRead: true,
      }),
    );
    return res.Item ? PassRecordSchema.parse(res.Item['data']) : null;
  }

  async incrementOperatorRateLimit(
    cognitoSub: string,
    utcMinute: string,
    maxPerMinute: number,
  ): Promise<void> {
    const ttlEpochSeconds = Math.floor(Date.now() / 1000) + 120;
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: Keys.operatorRateLimit(cognitoSub, utcMinute),
          UpdateExpression:
            'ADD attempts :one SET ttlEpochSeconds = if_not_exists(ttlEpochSeconds, :ttl)',
          ConditionExpression: 'attribute_not_exists(attempts) OR attempts < :max',
          ExpressionAttributeValues: {
            ':one': 1,
            ':max': maxPerMinute,
            ':ttl': ttlEpochSeconds,
          },
        }),
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'ConditionalCheckFailedException') {
        throw new DomainError(
          'RATE_LIMITED',
          'Too many pickup lookup or confirmation attempts. Wait a minute and retry.',
        );
      }
      throw err;
    }
  }

  async redeemPassTransaction(params: {
    campaignId: string;
    codeDigest: string;
    operatorSub: string;
    idempotencyKey: string;
    receipt: PassReceipt;
    audit: AuditRecord;
    nowUtc: string;
    sms?: ReceiptJob;
    stock?: StockMovement;
  }): Promise<RedeemPassResult> {
    const fingerprint = `${params.operatorSub}|${params.codeDigest}`;
    const reqRecord: PickupRequestRecord = {
      idempotencyKey: params.idempotencyKey,
      fingerprint,
      receipt: params.receipt,
      createdAt: params.nowUtc,
    };

    try {
      await this.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.tableName,
                Item: {
                  ...Keys.pickupRequest(params.campaignId, params.idempotencyKey),
                  entityType: 'PICKUP_REQUEST',
                  data: reqRecord,
                },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              Update: {
                TableName: this.tableName,
                Key: Keys.pass(params.campaignId, params.codeDigest),
                UpdateExpression: 'SET #data.#state = :collected, #data.receipt = :receipt',
                ConditionExpression: 'attribute_exists(PK) AND #data.#state = :issued',
                ExpressionAttributeNames: { '#data': 'data', '#state': 'state' },
                ExpressionAttributeValues: {
                  ':collected': 'COLLECTED',
                  ':issued': 'ISSUED',
                  ':receipt': params.receipt,
                },
              },
            },
            {
              Update: {
                TableName: this.tableName,
                Key: Keys.campaignMeta(params.campaignId),
                UpdateExpression:
                  'SET #data.collectedCount = #data.collectedCount + :one, #data.collectedGrainGrams = #data.collectedGrainGrams + :grams',
                ConditionExpression: 'attribute_exists(PK) AND #data.#state = :published',
                ExpressionAttributeNames: { '#data': 'data', '#state': 'state' },
                ExpressionAttributeValues: {
                  ':one': 1,
                  ':grams': params.receipt.grainGrams,
                  ':published': 'PUBLISHED',
                },
              },
            },
            {
              Put: {
                TableName: this.tableName,
                Item: {
                  ...Keys.audit(params.campaignId, params.audit.timestamp, params.audit.auditId),
                  entityType: 'AUDIT',
                  data: params.audit,
                },
              },
            },
            ...this.stockItems(params.stock),
            ...enqueue(this.tableName, params.sms),
          ],
        }),
      );

      return { receipt: params.receipt, idempotentReplay: false };
    } catch (err) {
      if ((err as { name?: string })?.name !== 'TransactionCanceledException') {
        throw err;
      }

      const [reqRes, pass, campaign] = await Promise.all([
        this.doc.send(
          new GetCommand({
            TableName: this.tableName,
            Key: Keys.pickupRequest(params.campaignId, params.idempotencyKey),
            ConsistentRead: true,
          }),
        ),
        this.getPassByDigest(params.campaignId, params.codeDigest),
        this.getCampaign(params.campaignId),
      ]);

      const storedReq = reqRes.Item ? (reqRes.Item['data'] as PickupRequestRecord) : null;
      if (storedReq) {
        if (storedReq.fingerprint === fingerprint) {
          return { receipt: storedReq.receipt, idempotentReplay: true };
        }
        throw new DomainError(
          'STALE_VERSION',
          'Idempotency key was already used for a different pickup request.',
        );
      }

      if (!pass) {
        throw new DomainError('NOT_FOUND', 'Pickup code not found in this campaign.');
      }
      if (pass.state === 'COLLECTED') {
        throw new DomainError('ALREADY_COLLECTED', 'This pickup pass has already been collected.');
      }
      if (!campaign || campaign.state !== 'PUBLISHED') {
        throw new DomainError('PICKUP_WINDOW_CLOSED', 'Campaign is no longer open for pickup.');
      }
      if (params.stock && conditionalFailure(err, 4)) return this.stockFailure(params.stock);
      throw new DomainError('STALE_VERSION', 'Concurrent update conflict; please retry.');
    }
  }

  async listAuditEvents(campaignId: string): Promise<AuditRecord[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': `CAMPAIGN#${campaignId}`, ':prefix': 'AUDIT#' },
      }),
    );
    return (res.Items ?? []).map((item) => item['data'] as AuditRecord);
  }
}
