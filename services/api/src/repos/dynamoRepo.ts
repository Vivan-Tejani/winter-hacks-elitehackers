import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  CampaignSchema,
  DomainError,
  PolicyVersionSchema,
  RosterEntrySchema,
  SchoolSchema,
  StaffAssignmentSchema,
  type Campaign,
  type PolicyVersion,
  type RosterEntry,
  type School,
  type StaffAssignment,
} from '@poshanpass/domain';
import { Keys } from '../db/keys.js';
import type { CampaignPage, PoshanPassRepository } from './types.js';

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
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client: DynamoDBClient = new DynamoDBClient({}),
  ) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async getStaffAssignment(cognitoSub: string): Promise<StaffAssignment | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.staffProfile(cognitoSub),
        ConsistentRead: true,
      }),
    );
    if (!res.Item) {
      return null;
    }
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

  async getSchool(schoolId: string): Promise<School | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.schoolProfile(schoolId),
      }),
    );
    if (!res.Item) {
      return null;
    }
    return SchoolSchema.parse(res.Item['data']);
  }

  async upsertSchool(school: School): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...Keys.schoolProfile(school.schoolId),
          entityType: 'SCHOOL',
          data: school,
        },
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
          ExpressionAttributeValues: {
            ':pk': `SCHOOL#${schoolId}`,
            ':prefix': 'STUDENT#',
          },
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
      new GetCommand({
        TableName: this.tableName,
        Key: Keys.policy(jurisdiction, version),
      }),
    );
    if (!res.Item) {
      return null;
    }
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
        ExpressionAttributeValues: {
          ':gsi1pk': `SCHOOL#${schoolId}#CAMPAIGNS`,
        },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: options.cursor ? decodeCursor(options.cursor) : undefined,
      }),
    );

    const items = (res.Items ?? []).map((item) => CampaignSchema.parse(item['data']));
    return {
      items,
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
    if (!res.Item) {
      return null;
    }
    return CampaignSchema.parse(res.Item['data']);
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
}
