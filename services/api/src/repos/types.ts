import type {
  Alert, Recovery,
  ReviewEvent,
  ReviewRecord,
  ApprovalOrder,
  Campaign,
  NoticeRecord,
  PassReceipt,
  PassRecord,
  PolicyVersion,
  RosterEntry,
  School,
  StaffAssignment,
} from '@poshanpass/domain';
import type { NoticeOcrSuggestions, OcrAttemptRecord } from '@poshanpass/ocr';
import type { ReceiptJob, SmsStore } from '../sms/receipts.js';
import type { StockBalance, StockMovement, StockReceipt } from './stock.js';
import type { AllowedContentType } from '../files/validator.js';

export type FilePurpose = 'CLOSURE_NOTICE' | 'APPROVAL_ORDER' | 'RECOVERY_ORDER';

export interface StoredFileRecord {
  fileId: string;
  schoolId: string;
  purpose: FilePurpose;
  s3Key: string;
  s3VersionId?: string;
  contentType: AllowedContentType;
  sizeBytes?: number;
  pageCount?: number;
  status: 'UPLOADING' | 'READY';
  uploadedBySub: string;
  createdAt: string;
  completedAt?: string;
}

export interface StoredNoticeRecord extends NoticeRecord {
  currentAttemptId?: string;
  suggestions?: NoticeOcrSuggestions;
}

export interface AuditRecord {
  auditId: string;
  campaignId: string;
  action: string;
  actorSub: string;
  version: number;
  timestamp: string;
  reason?: string;
}

export interface PickupRequestRecord {
  idempotencyKey: string;
  fingerprint: string;
  receipt: PassReceipt;
  createdAt: string;
}

export interface RedeemPassResult {
  receipt: PassReceipt;
  idempotentReplay: boolean;
}

export interface CampaignPage {
  items: Campaign[];
  nextCursor: string | null;
}

export interface PoshanPassRepository {
  readonly sms: SmsStore;
  getStock(schoolId: string, siteId: string): Promise<StockBalance>;
  receiveStock(schoolId: string, siteId: string, receipt: StockReceipt): Promise<void>;
  recordAlert(schoolId: string, alert: Alert): Promise<boolean>;
  listAlerts(schoolId: string): Promise<Alert[]>;
  listRecoveries(schoolId: string): Promise<Recovery[]>;
  getRecovery(schoolId: string, id: string): Promise<Recovery | undefined>;
  saveRecovery(row: Recovery, stock?: StockMovement, sms?: ReceiptJob): Promise<boolean>;
  listReviews(schoolId: string): Promise<ReviewRecord[]>;
  getReview(schoolId: string, studentId: string): Promise<ReviewRecord | undefined>;
  listReviewEvents(schoolId: string, studentId: string): Promise<ReviewEvent[]>;
  getReviewEvent(schoolId: string, studentId: string, version: number): Promise<ReviewEvent | undefined>;
  saveReview(schoolId: string, record: ReviewRecord, event: ReviewEvent): Promise<boolean>;

  getStaffAssignment(cognitoSub: string): Promise<StaffAssignment | null>;
  upsertStaffAssignment(staff: StaffAssignment): Promise<void>;
  getSchool(schoolId: string): Promise<School | null>;
  upsertSchool(school: School): Promise<void>;
  listRoster(schoolId: string): Promise<RosterEntry[]>;
  upsertRosterEntry(schoolId: string, entry: RosterEntry): Promise<void>;
  getPolicy(jurisdiction: string, version: number): Promise<PolicyVersion | null>;
  upsertPolicy(policy: PolicyVersion): Promise<void>;

  createFile(file: StoredFileRecord): Promise<void>;
  getFile(schoolId: string, fileId: string): Promise<StoredFileRecord | null>;
  completeFile(file: StoredFileRecord): Promise<void>;

  saveNoticeAndAttempt(notice: StoredNoticeRecord, attempt?: OcrAttemptRecord): Promise<void>;
  getNotice(schoolId: string, noticeId: string): Promise<StoredNoticeRecord | null>;
  listNoticesBySchool(schoolId: string): Promise<StoredNoticeRecord[]>;
  getOcrAttempt(
    schoolId: string,
    noticeId: string,
    attemptId: string,
  ): Promise<OcrAttemptRecord | null>;
  applyOcrResult(params: {
    schoolId: string;
    noticeId: string;
    attemptId: string;
    jobId: string;
    status: 'SUCCEEDED' | 'FAILED';
    suggestions?: NoticeOcrSuggestions;
    errorCode?: string;
    nowUtc: string;
  }): Promise<'APPLIED' | 'IGNORED_STALE_OR_CONFIRMED'>;

  saveApprovalOrder(approval: ApprovalOrder): Promise<void>;
  getApprovalOrder(schoolId: string, approvalId: string): Promise<ApprovalOrder | null>;
  listApprovalsBySchool(schoolId: string): Promise<ApprovalOrder[]>;

  listCampaignsBySchool(
    schoolId: string,
    options?: { limit?: number; cursor?: string | null },
  ): Promise<CampaignPage>;
  getCampaign(campaignId: string): Promise<Campaign | null>;
  saveCampaign(campaign: Campaign, createdAtIso?: string): Promise<void>;
  /** Replaces a draft only if it is still a DRAFT at expectedVersion. */
  updateDraftCampaign(params: { campaign: Campaign; expectedVersion: number }): Promise<void>;
  approveCampaignWithDateReservations(params: {
    campaign: Campaign;
    expectedVersion: number;
    datesToReserve: readonly string[];
    audit: AuditRecord;
  }): Promise<void>;
  transitionCampaignWithAudit(params: {
    campaign: Campaign;
    expectedVersion: number;
    audit: AuditRecord;
    datesToRelease?: readonly string[];
    stock?: StockMovement;
  }): Promise<void>;
  publishCampaignWithPasses(params: {
    campaign: Campaign;
    expectedVersion: number;
    passes: readonly PassRecord[];
    stock?: StockMovement;
    audit: AuditRecord;
  }): Promise<{ campaign: Campaign; idempotentReplay: boolean }>;
  listCampaignPasses(campaignId: string): Promise<PassRecord[]>;
  getPassByDigest(campaignId: string, codeDigest: string): Promise<PassRecord | null>;
  incrementOperatorRateLimit(cognitoSub: string, utcMinute: string, maxPerMinute: number): Promise<void>;
  redeemPassTransaction(params: {
    campaignId: string;
    codeDigest: string;
    operatorSub: string;
    idempotencyKey: string;
    receipt: PassReceipt;
    audit: AuditRecord;
    nowUtc: string;
    sms?: ReceiptJob;
    stock?: StockMovement;
  }): Promise<RedeemPassResult>;
  listAuditEvents(campaignId: string): Promise<AuditRecord[]>;
}
