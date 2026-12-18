import { DeleteCommand, GetCommand, PutCommand, QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { Contact, ReceiptJob, SmsStore } from './receipts.js';

const pk = (schoolId: string) => 'SMS#' + schoolId;
const jobKey = (schoolId: string, id: string) => ({ PK: pk(schoolId), SK: 'JOB#' + id });
const contactKey = (schoolId: string, id: string) => ({ PK: pk(schoolId), SK: 'CONTACT#' + id });
const dueKey = (ms: number) => String(ms).padStart(15, '0');

function item(job: ReceiptJob) {
  return {
    ...jobKey(job.schoolId, job.id), data: job,
    ttlEpochSeconds: Math.floor(Date.parse(job.collectedAt) / 1000) + 30 * 86400,
    ...(job.due === undefined ? {} : { GSI1PK: 'SMS_DUE', GSI1SK: dueKey(job.due) }),
  };
}

// Included only in the original conditional redemption write, never on receipt replay.
export function enqueue(table: string, job?: ReceiptJob) {
  return job ? [{ Put: { TableName: table, Item: item(job), ConditionExpression: 'attribute_not_exists(PK)' } }] : [];
}

export class DynamoSmsStore implements SmsStore {
  constructor(private readonly table: string, private readonly db: DynamoDBDocumentClient) {}
  private async read<T>(Key: { PK: string; SK: string }): Promise<T | undefined> {
    const { Item } = await this.db.send(new GetCommand({ TableName: this.table, Key, ConsistentRead: true }));
    return Item?.['data'] as T | undefined;
  }
  contact(school: string, id: string) {
    return this.read<Contact>(contactKey(school, id));
  }
  get(school: string, id: string) {
    return this.read<ReceiptJob>(jobKey(school, id));
  }
  async setContact(school: string, id: string, value: Contact | null) {
    const Key = contactKey(school, id);
    if (value) await this.db.send(new PutCommand({ TableName: this.table, Item: { ...Key, data: value } }));
    else await this.db.send(new DeleteCommand({ TableName: this.table, Key }));
  }
  private async list<T>(school: string, prefix: string, limit?: number) {
    const items: T[] = [];
    let cursor: import('@aws-sdk/lib-dynamodb').QueryCommandOutput['LastEvaluatedKey'];
    do {
      const page = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ScanIndexForward: false,
        KeyConditionExpression: 'PK = :school AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':school': pk(school), ':prefix': prefix },
        ...(limit ? { Limit: limit } : {}), ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
      items.push(...(page.Items ?? []).map(i => i['data'] as T));
      cursor = page.LastEvaluatedKey;
    } while (cursor && !limit);
    return items;
  }
  contacts(school: string) { return this.list<Contact>(school, 'CONTACT#'); }
  recent(school: string) { return this.list<ReceiptJob>(school, 'JOB#', 50); }
  async due(now: number) {
    const page = await this.db.send(new QueryCommand({
      TableName: this.table, IndexName: 'GSI1', Limit: 20,
      KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK <= :now',
      ExpressionAttributeValues: { ':pk': 'SMS_DUE', ':now': dueKey(now) },
    }));
    return (page.Items ?? []).map(i => i['data'] as ReceiptJob);
  }
  async replace(job: ReceiptJob, previousVersion: number) {
    try {
      await this.db.send(new PutCommand({
        TableName: this.table, Item: item(job),
        ConditionExpression: '#d.#v = :previous',
        ExpressionAttributeNames: { '#d': 'data', '#v': 'version' },
        ExpressionAttributeValues: { ':previous': previousVersion },
      }));
      return true;
    } catch (error) {
      if ((error as Error).name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  }
}

export class MemorySmsStore implements SmsStore {
  private readonly rows = new Map<string, ReceiptJob>();
  private readonly recipients = new Map<string, Contact>();
  enqueue(job: ReceiptJob) {
    this.rows.set(JSON.stringify(jobKey(job.schoolId, job.id)), structuredClone(job));
  }
  async get(school: string, id: string) {
    return structuredClone(this.rows.get(JSON.stringify(jobKey(school, id))));
  }
  async replace(job: ReceiptJob, previousVersion: number) {
    if (this.rows.get(JSON.stringify(jobKey(job.schoolId, job.id)))?.version !== previousVersion) return false;
    this.enqueue(job);
    return true;
  }
  async contact(school: string, id: string) {
    return structuredClone(this.recipients.get(JSON.stringify(contactKey(school, id))));
  }
  async setContact(school: string, id: string, value: Contact | null) {
    const key = JSON.stringify(contactKey(school, id));
    if (value) this.recipients.set(key, structuredClone(value));
    else this.recipients.delete(key);
  }
  async contacts(school: string) {
    return structuredClone([...this.recipients].filter(([key]) => JSON.parse(key).PK === pk(school)).map(([, c]) => c));
  }
  async recent(school: string) {
    return structuredClone([...this.rows.values()].filter(j => j.schoolId === school)
      .sort((a, b) => b.id.localeCompare(a.id)).slice(0, 50));
  }
  async due(now: number) {
    return structuredClone([...this.rows.values()].filter(j => j.due !== undefined && j.due <= now));
  }
}
