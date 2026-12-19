import {
  DomainError,
  type Alert, type Recovery,
  type ReviewEvent,
  type ReviewRecord,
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
import type {
  AuditRecord,
  CampaignPage,
  PickupRequestRecord,
  PoshanPassRepository,
  RedeemPassResult,
  StoredFileRecord,
  StoredNoticeRecord,
} from './types.js';

import { MemorySmsStore } from '../sms/store.js';
import type { ReceiptJob } from '../sms/receipts.js';
import { assertSameReceipt, emptyStock, insufficientStock, stockDelta, type StockBalance, type StockMovement, type StockReceipt } from './stock.js';

interface StoredCampaign {
  campaign: Campaign;
  createdAtIso: string;
}

/**
 * Deterministic in-memory repository for local development and automated tests.
 */
export class MemoryPoshanPassRepository implements PoshanPassRepository {
  readonly sms = new MemorySmsStore();
  private readonly staffBySub = new Map<string, StaffAssignment>();
  private readonly schoolsById = new Map<string, School>();
  private readonly rosterBySchool = new Map<string, Map<string, RosterEntry>>();
  private readonly policies = new Map<string, PolicyVersion>();
  private readonly files = new Map<string, StoredFileRecord>();
  private readonly notices = new Map<string, StoredNoticeRecord>();
  private readonly ocrAttempts = new Map<string, OcrAttemptRecord>();
  private readonly approvals = new Map<string, ApprovalOrder>();
  private readonly campaignsById = new Map<string, StoredCampaign>();
  private readonly reservedDates = new Map<string, string>(); // `${schoolId}#${date}` -> campaignId
  private readonly passesByCampaign = new Map<string, Map<string, PassRecord>>();
  private readonly pickupRequests = new Map<string, PickupRequestRecord>();
  private readonly rateLimits = new Map<string, number>();
  private readonly auditsByCampaign = new Map<string, AuditRecord[]>();

  private readonly stock = new Map<string, StockBalance>();
  private readonly stockReceipts = new Map<string, StockReceipt>();

  async getStock(schoolId: string, siteId: string): Promise<StockBalance> {
    return { ...(this.stock.get(JSON.stringify([schoolId, siteId])) ?? emptyStock) };
  }

  async receiveStock(schoolId: string, siteId: string, receipt: StockReceipt): Promise<void> {
    const key = JSON.stringify([schoolId, siteId, receipt.reference.toUpperCase()]);
    const saved = this.stockReceipts.get(key);
    if (saved) return assertSameReceipt(saved, receipt);
    this.applyStock({ schoolId, siteId, kind: 'receive', grams: receipt.grams });
    this.stockReceipts.set(key, { ...receipt });
  }

  private applyStock(movement: StockMovement): void {
    const key = JSON.stringify([movement.schoolId, movement.siteId]);
    const current = this.stock.get(key) ?? emptyStock;
    const delta = stockDelta(movement);
    const result = {
      availableGrams: current.availableGrams + delta.availableGrams,
      reservedGrams: current.reservedGrams + delta.reservedGrams,
      distributedGrams: current.distributedGrams + delta.distributedGrams,
    };
    if (result.availableGrams < 0) throw insufficientStock(movement.grams, current.availableGrams);
    if (result.reservedGrams < 0) throw new DomainError('INCONSISTENT_HISTORY', 'Recorded stock reservation is missing.');
    this.stock.set(key, result);
  }

  async getStaffAssignment(cognitoSub: string): Promise<StaffAssignment | null> {
    return this.staffBySub.get(cognitoSub) ?? null;
  }

  async upsertStaffAssignment(staff: StaffAssignment): Promise<void> {
    this.staffBySub.set(staff.cognitoSub, staff);
  }

  private readonly alerts = new Map<string, Map<string, Alert>>();
  private readonly recoveryEvents = new Map<string, Map<string, Recovery[]>>();

  async recordAlert(schoolId: string, alert: Alert) {
    const alerts = this.alerts.get(schoolId) ?? new Map<string, Alert>();
    if (alerts.has(alert.id)) return false;
    const current = this.reviews.get(schoolId)?.get(alert.studentId);
    if ((current?.version ?? 0) !== alert.reviewVersion) return false;
    alerts.set(alert.id, structuredClone(alert));
    this.alerts.set(schoolId, alerts);
    return true;
  }

  async listAlerts(schoolId: string) {
    return structuredClone(Array.from(this.alerts.get(schoolId)?.values() ?? []));
  }

  async listRecoveries(schoolId: string) {
    return structuredClone(Array.from(this.recoveryEvents.get(schoolId)?.values() ?? [], events => events.at(-1)!));
  }

  async getRecovery(schoolId: string, id: string) {
    return structuredClone(this.recoveryEvents.get(schoolId)?.get(id)?.at(-1));
  }

  async saveRecovery(row: Recovery, stock?: StockMovement, sms?: ReceiptJob) {
    const records = this.recoveryEvents.get(row.schoolId) ?? new Map<string, Recovery[]>();
    const events = records.get(row.id) ?? [];
    if (events.length !== row.version - 1 || events.at(-1)?.status === 'COLLECTED') return false;
    if (stock) this.applyStock(stock);
    if (sms) this.sms.enqueue(sms);
    events.push(structuredClone(row));
    records.set(row.id, events);
    this.recoveryEvents.set(row.schoolId, records);
    return true;
  }

  private readonly reviews = new Map<string, Map<string, ReviewRecord>>();
  private readonly reviewLog = new Map<string, ReviewEvent[]>();

  async listReviews(schoolId: string) {
    return structuredClone(Array.from(this.reviews.get(schoolId)?.values() ?? []));
  }

  async getReview(schoolId: string, studentId: string) {
    return structuredClone(this.reviews.get(schoolId)?.get(studentId));
  }

  async listReviewEvents(schoolId: string, studentId: string) {
    return structuredClone(this.reviewLog.get(JSON.stringify([schoolId, studentId])) ?? []);
  }

  async getReviewEvent(schoolId: string, studentId: string, version: number) {
    return structuredClone(this.reviewLog.get(JSON.stringify([schoolId, studentId]))?.[version - 1]);
  }

  async saveReview(schoolId: string, record: ReviewRecord, event: ReviewEvent) {
    // No await between checking the version and committing both entries.
    const records = this.reviews.get(schoolId) ?? new Map<string, ReviewRecord>();
    const key = JSON.stringify([schoolId, record.studentId]);
    const events = this.reviewLog.get(key) ?? [];
    if ((records.get(record.studentId)?.version ?? 0) !== record.version - 1 ||
        events.length !== record.version - 1) return false;
    records.set(record.studentId, structuredClone(record));
    events.push(structuredClone(event));
    this.reviews.set(schoolId, records);
    this.reviewLog.set(key, events);
    return true;
  }

  async getSchool(schoolId: string): Promise<School | null> {
    return this.schoolsById.get(schoolId) ?? null;
  }

  async upsertSchool(school: School): Promise<void> {
    this.schoolsById.set(school.schoolId, school);
  }

  async listRoster(schoolId: string): Promise<RosterEntry[]> {
    const map = this.rosterBySchool.get(schoolId);
    if (!map) {
      return [];
    }
    return [...map.values()].sort((a, b) => a.studentId.localeCompare(b.studentId));
  }

  async upsertRosterEntry(schoolId: string, entry: RosterEntry): Promise<void> {
    let map = this.rosterBySchool.get(schoolId);
    if (!map) {
      map = new Map<string, RosterEntry>();
      this.rosterBySchool.set(schoolId, map);
    }
    map.set(entry.studentId, entry);
  }

  async getPolicy(jurisdiction: string, version: number): Promise<PolicyVersion | null> {
    return this.policies.get(`${jurisdiction}#${version}`) ?? null;
  }

  async upsertPolicy(policy: PolicyVersion): Promise<void> {
    this.policies.set(`${policy.jurisdiction}#${policy.version}`, policy);
  }

  async createFile(file: StoredFileRecord): Promise<void> {
    this.files.set(`${file.schoolId}#${file.fileId}`, file);
  }

  async getFile(schoolId: string, fileId: string): Promise<StoredFileRecord | null> {
    return this.files.get(`${schoolId}#${fileId}`) ?? null;
  }

  async completeFile(file: StoredFileRecord): Promise<void> {
    if (file.purpose === 'RECOVERY_ORDER' &&
        this.files.get(`${file.schoolId}#${file.fileId}`)?.status !== 'UPLOADING') return;
    this.files.set(`${file.schoolId}#${file.fileId}`, file);
  }

  async saveNoticeAndAttempt(notice: StoredNoticeRecord, attempt?: OcrAttemptRecord): Promise<void> {
    this.notices.set(`${notice.schoolId}#${notice.noticeId}`, notice);
    if (attempt) {
      this.ocrAttempts.set(`${attempt.schoolId}#${attempt.noticeId}#${attempt.attemptId}`, attempt);
    }
  }

  async getNotice(schoolId: string, noticeId: string): Promise<StoredNoticeRecord | null> {
    return this.notices.get(`${schoolId}#${noticeId}`) ?? null;
  }

  async listNoticesBySchool(schoolId: string): Promise<StoredNoticeRecord[]> {
    return [...this.notices.values()]
      .filter((n) => n.schoolId === schoolId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getOcrAttempt(
    schoolId: string,
    noticeId: string,
    attemptId: string,
  ): Promise<OcrAttemptRecord | null> {
    return this.ocrAttempts.get(`${schoolId}#${noticeId}#${attemptId}`) ?? null;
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
    const noticeKey = `${params.schoolId}#${params.noticeId}`;
    const attemptKey = `${params.schoolId}#${params.noticeId}#${params.attemptId}`;
    const notice = this.notices.get(noticeKey);
    const attempt = this.ocrAttempts.get(attemptKey);

    if (
      !notice ||
      !attempt ||
      notice.status === 'CONFIRMED' ||
      notice.currentAttemptId !== params.attemptId ||
      attempt.status !== 'PENDING'
    ) {
      return 'IGNORED_STALE_OR_CONFIRMED';
    }

    this.ocrAttempts.set(attemptKey, {
      ...attempt,
      status: params.status,
      jobId: params.jobId,
      updatedAt: params.nowUtc,
      ...(params.errorCode ? { errorCode: params.errorCode } : {}),
    });

    this.notices.set(noticeKey, {
      ...notice,
      status: params.status === 'SUCCEEDED' ? 'OCR_READY' : 'OCR_FAILED',
      updatedAt: params.nowUtc,
      ...(params.suggestions ? { suggestions: params.suggestions } : {}),
    });

    return 'APPLIED';
  }

  async saveApprovalOrder(approval: ApprovalOrder): Promise<void> {
    this.approvals.set(`${approval.schoolId}#${approval.approvalId}`, approval);
  }

  async getApprovalOrder(schoolId: string, approvalId: string): Promise<ApprovalOrder | null> {
    return this.approvals.get(`${schoolId}#${approvalId}`) ?? null;
  }

  async listApprovalsBySchool(schoolId: string): Promise<ApprovalOrder[]> {
    return [...this.approvals.values()].filter((a) => a.schoolId === schoolId);
  }

  async listCampaignsBySchool(
    schoolId: string,
    options: { limit?: number; cursor?: string | null } = {},
  ): Promise<CampaignPage> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const matching = [...this.campaignsById.values()]
      .filter((entry) => entry.campaign.schoolId === schoolId)
      .sort((a, b) => {
        const cmp = b.createdAtIso.localeCompare(a.createdAtIso);
        return cmp !== 0 ? cmp : b.campaign.campaignId.localeCompare(a.campaign.campaignId);
      });

    let startIdx = 0;
    if (options.cursor) {
      const idx = matching.findIndex((entry) => entry.campaign.campaignId === options.cursor);
      if (idx >= 0) {
        startIdx = idx + 1;
      }
    }

    const slice = matching.slice(startIdx, startIdx + limit);
    const last = slice[slice.length - 1];
    const hasMore = startIdx + slice.length < matching.length;

    return {
      items: slice.map((entry) => entry.campaign),
      nextCursor: hasMore && last ? last.campaign.campaignId : null,
    };
  }

  async getCampaign(campaignId: string): Promise<Campaign | null> {
    return this.campaignsById.get(campaignId)?.campaign ?? null;
  }

  async saveCampaign(campaign: Campaign, createdAtIso?: string): Promise<void> {
    const existing = this.campaignsById.get(campaign.campaignId);
    this.campaignsById.set(campaign.campaignId, {
      campaign,
      createdAtIso: existing?.createdAtIso ?? createdAtIso ?? new Date().toISOString(),
    });
  }

  async updateDraftCampaign(params: { campaign: Campaign; expectedVersion: number }): Promise<void> {
    const existing = this.campaignsById.get(params.campaign.campaignId);
    if (
      !existing ||
      existing.campaign.state !== 'DRAFT' ||
      existing.campaign.version !== params.expectedVersion
    ) {
      throw new DomainError('STALE_VERSION', 'The draft changed. Reload it and try again.');
    }
    this.campaignsById.set(params.campaign.campaignId, { ...existing, campaign: params.campaign });
  }

  async approveCampaignWithDateReservations(params: {
    campaign: Campaign;
    expectedVersion: number;
    datesToReserve: readonly string[];
    audit: AuditRecord;
  }): Promise<void> {
    const existing = this.campaignsById.get(params.campaign.campaignId);
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Campaign not found.');
    }
    if (existing.campaign.version !== params.expectedVersion) {
      throw new DomainError('STALE_VERSION', 'Campaign version mismatch during approval.');
    }

    const conflicts: string[] = [];
    for (const date of params.datesToReserve) {
      const owner = this.reservedDates.get(`${params.campaign.schoolId}#${date}`);
      if (owner && owner !== params.campaign.campaignId) {
        conflicts.push(date);
      }
    }
    if (conflicts.length > 0) {
      throw new DomainError(
        'DATE_OVERLAP_CONFLICT',
        `Covered dates already reserved by another approved campaign: ${conflicts.join(', ')}`,
        [{ field: 'dates', message: `Conflicting dates: ${conflicts.join(', ')}` }],
      );
    }

    for (const date of params.datesToReserve) {
      this.reservedDates.set(`${params.campaign.schoolId}#${date}`, params.campaign.campaignId);
    }

    this.campaignsById.set(params.campaign.campaignId, {
      ...existing,
      campaign: params.campaign,
    });

    const list = this.auditsByCampaign.get(params.campaign.campaignId) ?? [];
    list.push(params.audit);
    this.auditsByCampaign.set(params.campaign.campaignId, list);
  }

  async transitionCampaignWithAudit(params: {
    campaign: Campaign;
    expectedVersion: number;
    audit: AuditRecord;
    datesToRelease?: readonly string[];
    stock?: StockMovement;
  }): Promise<void> {
    const existing = this.campaignsById.get(params.campaign.campaignId);
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Campaign not found.');
    }
    if (existing.campaign.version !== params.expectedVersion) {
      throw new DomainError('STALE_VERSION', 'Campaign version mismatch.');
    }
    // Pickups change collectedCount without bumping the version (mirrors the DynamoDB condition).
    if (existing.campaign.collectedCount !== params.campaign.collectedCount) {
      throw new DomainError(
        'STALE_VERSION',
        'The campaign changed or a pickup was just recorded. Reload and try again.',
      );
    }

    if (params.stock) this.applyStock(params.stock);
    if (params.datesToRelease) {
      for (const date of params.datesToRelease) {
        const key = `${params.campaign.schoolId}#${date}`;
        if (this.reservedDates.get(key) === params.campaign.campaignId) {
          this.reservedDates.delete(key);
        }
      }
    }

    this.campaignsById.set(params.campaign.campaignId, {
      ...existing,
      campaign: params.campaign,
    });

    const list = this.auditsByCampaign.get(params.campaign.campaignId) ?? [];
    list.push(params.audit);
    this.auditsByCampaign.set(params.campaign.campaignId, list);
  }

  async publishCampaignWithPasses(params: {
    campaign: Campaign;
    expectedVersion: number;
    passes: readonly PassRecord[];
    stock?: StockMovement;
    audit: AuditRecord;
  }): Promise<{ campaign: Campaign; idempotentReplay: boolean }> {
    const existing = this.campaignsById.get(params.campaign.campaignId);
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Campaign not found.');
    }

    if (
      existing.campaign.state === 'PUBLISHED' &&
      existing.campaign.version === params.expectedVersion
    ) {
      return { campaign: existing.campaign, idempotentReplay: true };
    }

    if (
      existing.campaign.state !== 'APPROVED' ||
      existing.campaign.version !== params.expectedVersion
    ) {
      throw new DomainError('STALE_VERSION', 'Campaign state or version changed before publish.');
    }

    const passMap = new Map<string, PassRecord>(this.passesByCampaign.get(params.campaign.campaignId));
    for (const pass of params.passes) {
      if (passMap.has(pass.codeDigest)) {
        throw new DomainError('STALE_VERSION', 'Duplicate pass key detected during publish.');
      }
      passMap.set(pass.codeDigest, pass);
    }

    if (params.stock) this.applyStock(params.stock);
    // Commit passes, campaign, and audit together
    this.passesByCampaign.set(params.campaign.campaignId, passMap);
    this.campaignsById.set(params.campaign.campaignId, {
      ...existing,
      campaign: params.campaign,
    });
    const list = this.auditsByCampaign.get(params.campaign.campaignId) ?? [];
    list.push(params.audit);
    this.auditsByCampaign.set(params.campaign.campaignId, list);

    return { campaign: params.campaign, idempotentReplay: false };
  }

  async listCampaignPasses(campaignId: string): Promise<PassRecord[]> {
    const map = this.passesByCampaign.get(campaignId);
    if (!map) return [];
    return [...map.values()].sort((a, b) => a.studentId.localeCompare(b.studentId));
  }

  async getPassByDigest(campaignId: string, codeDigest: string): Promise<PassRecord | null> {
    return this.passesByCampaign.get(campaignId)?.get(codeDigest) ?? null;
  }

  async incrementOperatorRateLimit(
    cognitoSub: string,
    utcMinute: string,
    maxPerMinute: number,
  ): Promise<void> {
    const key = `${cognitoSub}#${utcMinute}`;
    const current = this.rateLimits.get(key) ?? 0;
    if (current >= maxPerMinute) {
      throw new DomainError(
        'RATE_LIMITED',
        'Too many pickup lookup or confirmation attempts. Wait a minute and retry.',
      );
    }
    this.rateLimits.set(key, current + 1);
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
    const reqKey = `${params.campaignId}#${params.idempotencyKey}`;
    const existingReq = this.pickupRequests.get(reqKey);

    if (existingReq) {
      if (existingReq.fingerprint === fingerprint) {
        return { receipt: existingReq.receipt, idempotentReplay: true };
      }
      throw new DomainError(
        'STALE_VERSION',
        'Idempotency key was already used for a different pickup request.',
      );
    }

    const storedCampaign = this.campaignsById.get(params.campaignId);
    if (!storedCampaign) {
      throw new DomainError('NOT_FOUND', 'Campaign not found.');
    }
    if (storedCampaign.campaign.state !== 'PUBLISHED') {
      throw new DomainError('PICKUP_WINDOW_CLOSED', 'Campaign is no longer open for pickup.');
    }

    const passMap = this.passesByCampaign.get(params.campaignId);
    const pass = passMap?.get(params.codeDigest);
    if (!pass) {
      throw new DomainError('NOT_FOUND', 'Pickup code not found in this campaign.');
    }
    if (pass.state === 'COLLECTED') {
      throw new DomainError('ALREADY_COLLECTED', 'This pickup pass has already been collected.');
    }
    if (pass.state !== 'ISSUED') {
      throw new DomainError('PICKUP_WINDOW_CLOSED', 'Pass is not redeemable in its current state.');
    }

    const updatedPass: PassRecord = {
      ...pass,
      state: 'COLLECTED',
      receipt: params.receipt,
    };
    const updatedCampaign: Campaign = {
      ...storedCampaign.campaign,
      collectedCount: storedCampaign.campaign.collectedCount + 1,
      collectedGrainGrams: storedCampaign.campaign.collectedGrainGrams + pass.grainGrams,
    };

    if (params.stock) this.applyStock(params.stock);
    if (params.sms) this.sms.enqueue(params.sms);
    passMap!.set(params.codeDigest, updatedPass);
    this.campaignsById.set(params.campaignId, {
      ...storedCampaign,
      campaign: updatedCampaign,
    });
    this.pickupRequests.set(reqKey, {
      idempotencyKey: params.idempotencyKey,
      fingerprint,
      receipt: params.receipt,
      createdAt: params.nowUtc,
    });
    const list = this.auditsByCampaign.get(params.campaignId) ?? [];
    list.push(params.audit);
    this.auditsByCampaign.set(params.campaignId, list);

    return { receipt: params.receipt, idempotentReplay: false };
  }

  async listAuditEvents(campaignId: string): Promise<AuditRecord[]> {
    return [...(this.auditsByCampaign.get(campaignId) ?? [])];
  }
}
