import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import {
  ReviewActionSchema,
  RecoveryActionSchema,
  assertExpectedVersion,
  assertStaffAuthorized,
  calculateCampaignAllocation,
  computeFamilyPassStatus,
  DEFAULT_TIMEZONE,
  DomainError,
  IsoCalendarDateSchema,
  normalizeExplicitDates,
  PickupWindowSchema,
  StudentBandSchema,
  ClosureCauseSchema,
  toApiError,
  transitionCampaign,
  type ApiError,
  type Campaign,
  type PassRecord,
} from '@poshanpass/domain';
import type {
  AudioSynthesisPort,
  DocumentStoragePort,
  TextractStarterPort,
  TokenSecretPort,
} from '../adapters/ports.js';
import { ContactAction, receiptSms } from './sms.js';
import { newJob, type SmsConfig } from '../sms/receipts.js';
import { authenticateStaffRequest } from '../auth/jwt.js';
import {
  derivePickupCode,
  computeCodeDigest,
  generateCampaignPassEntries,
  signFamilyToken,
  verifyFamilyToken,
} from '../crypto/tokens.js';
import { composeFamilyMessages, formatGroupedCode, TEMPLATE_VERSION } from '../family/templates.js';
import { suggestFromPdfText } from '../files/pdfText.js';
import { MAX_UPLOAD_BYTES, validateUploadedDocument } from '../files/validator.js';
import { buildConsistentCampaignReport, formatReportCsv } from '../reports/reconcile.js';
import type { PoshanPassRepository, StoredFileRecord, StoredNoticeRecord } from '../repos/types.js';
import { getInbox } from '../reports/reminders.js';
import { recoveries, recoveryFamilyPass } from './recoveries.js';
import { getFollowUps, saveFollowUp } from './followUps.js';

export function jsonResponse(
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
    body: JSON.stringify(body),
  };
}

export function errorResponse(
  statusCode: number,
  error: ApiError,
  headers: Record<string, string> = {},
): APIGatewayProxyStructuredResultV2 {
  return jsonResponse(statusCode, error, headers);
}

export interface StaffHandlerDeps {
  sms?: SmsConfig;
  repo: PoshanPassRepository;
  storage?: DocumentStoragePort;
  textractStarter?: TextractStarterPort;
  tokenSecret?: TokenSecretPort;
  localAuthMode?: boolean;
  now?: () => string;
}

function getMethodAndPath(event: APIGatewayProxyEventV2): { method: string; path: string } {
  const method = (event.requestContext.http?.method ?? 'GET').toUpperCase();
  const path = event.rawPath || '/';
  return { method, path };
}

function safeDecodePathParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Malformed path parameter.');
  }
}

function parseJsonBody<T>(event: APIGatewayProxyEventV2, schema: z.ZodType<T>): T {
  let raw: unknown;
  try {
    const bodyText = event.isBase64Encoded
      ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
      : (event.body ?? '');
    raw = bodyText.length > 0 ? JSON.parse(bodyText) : {};
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Malformed JSON request body.');
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'Request validation failed.',
      parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    );
  }
  return parsed.data;
}

const CreateFileSchema = z.object({
  purpose: z.enum(['CLOSURE_NOTICE', 'APPROVAL_ORDER', 'RECOVERY_ORDER']),
  contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
});

const StartNoticeSchema = z.object({
  fileId: z.string().min(1),
  retryNoticeId: z.string().min(1).optional(),
});

const PatchNoticeSchema = z.object({
  issuer: z.string().trim().min(1),
  orderReference: z.string().trim().min(1),
  confirmedDates: z.array(IsoCalendarDateSchema).min(1),
  coveredBands: z.array(StudentBandSchema).min(1),
  closureCause: ClosureCauseSchema.optional(),
  confirm: z.boolean().default(true),
});

const CreateApprovalSchema = z.object({
  fileId: z.string().min(1),
  issuer: z.string().trim().min(1),
  orderReference: z.string().trim().min(1),
  approvedDates: z.array(IsoCalendarDateSchema).min(1),
  approvedBands: z.array(StudentBandSchema).min(1),
});

const VerifyApprovalSchema = z.object({
  status: z.enum(['VERIFIED', 'REJECTED']),
});

const DraftCampaignSchema = z.object({
  noticeId: z.string().min(1),
  approvalId: z.string().min(1),
  policyJurisdiction: z.string().min(1),
  policyVersion: z.number().int().positive(),
  selectedDates: z.array(IsoCalendarDateSchema).min(1),
  selectedBands: z.array(StudentBandSchema).min(1),
  pickupSiteId: z.string().min(1),
  pickupWindow: PickupWindowSchema,
  expectedVersion: z.number().int().positive().optional(),
});

const CampaignActionSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().optional(),
});

const PickupCodeRequestSchema = z.object({
  code: z.string().min(1),
});

function normalizeAndValidatePickupCode(rawCode: string): string {
  const cleaned = rawCode.replace(/[\s-]+/g, '');
  if (!/^\d{10}$/.test(cleaned)) {
    throw new DomainError('VALIDATION_ERROR', 'Pickup code must be exactly 10 digits.', [
      { field: 'code', message: 'Enter a valid 10-digit pickup code.' },
    ]);
  }
  return cleaned;
}

/**
 * Unexpected errors reach the caller as a generic message, so the real one goes to CloudWatch.
 * Only AWS error messages are logged in full; others could quote request data.
 */
function logUnexpectedError(context: string, requestId: string, err: unknown): string {
  const { name = 'Error', message, stack, $metadata } = (err ?? {}) as Error & {
    $metadata?: unknown;
  };
  console.error(context, {
    requestId,
    errorName: name,
    ...($metadata ? { message } : { at: stack?.split('\n').find((l) => /^\s+at /.test(l))?.trim() }),
  });
  return name;
}

const OPERATOR_RATE_LIMIT_PER_MINUTE = 30;

/**
 * Creates the staff HTTP API handler (also serves /v1/health).
 */
export function createStaffHttpHandler(deps: StaffHandlerDeps) {
  const nowIso = deps.now ?? (() => new Date().toISOString());

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const requestId = event.requestContext.requestId || 'local-req';
    const { method, path } = getMethodAndPath(event);
    const authOpts = deps.localAuthMode !== undefined ? { localAuthMode: deps.localAuthMode } : {};
    const followUps = /^\/v1\/schools\/([^/]*)\/follow-ups(?:\/([^/]*))?$/.exec(path);
    const actionPath = /^\/v1\/schools\/([^/]+)\/follow-ups\/([^/]+)\/actions$/.exec(path);
    const followUpHeaders = followUps || actionPath || path === '/v1/receipt-sms' || path === '/v1/notifications' || path === '/v1/recoveries' || path === '/v1/stock' ? { 'cache-control': 'no-store' } : undefined;

    try {
      if (method === 'GET' && path === '/v1/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'poshanpass-api',
          timezone: DEFAULT_TIMEZONE,
          requestId,
        });
      }

      if (path === '/v1/stock' && (method === 'GET' || method === 'POST')) {
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        const { staff } = auth;
        const school = await deps.repo.getSchool(staff.schoolId);
        if (!school || school.districtId !== staff.districtId ||
          (staff.role !== 'COORDINATOR' && (method === 'POST' || staff.role !== 'APPROVER'))) {
          throw new DomainError('FORBIDDEN', 'Stock is outside your assignment.');
        }
        const input = method === 'POST' ? parseJsonBody(event, z.object({
          siteId: z.string().min(1),
          grams: z.number().int().positive().max(10_000_000),
          reference: z.string().trim().min(3).max(100),
          requestId: z.string().uuid(),
        }).strict()) : undefined;
        const siteId = input?.siteId ?? event.queryStringParameters?.['siteId'];
        if (!siteId || !school.pickupSites.some(site => site.siteId === siteId)) {
          throw new DomainError('NOT_FOUND', 'Pickup site not found.');
        }
        if (input) {
          await deps.repo.receiveStock(staff.schoolId, siteId, {
            requestId: input.requestId, grams: input.grams, reference: input.reference,
            actorSub: auth.cognitoSub, receivedAt: nowIso(),
          });
        }
        return jsonResponse(200, { balance: await deps.repo.getStock(staff.schoolId, siteId) },
          { 'cache-control': 'no-store' });
      }

      if (method === 'GET' && path === '/v1/me') {
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        const school = await deps.repo.getSchool(auth.staff.schoolId);
        return jsonResponse(200, { staff: auth.staff, school });
      }

      if (path === '/v1/receipt-sms' && (method === 'GET' || method === 'POST')) {
        const { staff } = await authenticateStaffRequest(event, deps.repo, authOpts);
        const input = method === 'POST' ? parseJsonBody(event, ContactAction) : undefined;
        return jsonResponse(200, await receiptSms(deps.repo, staff, deps.sms, nowIso(), input), followUpHeaders);
      }

      if (method === 'GET' && path === '/v1/notifications') {
        const { staff } = await authenticateStaffRequest(event, deps.repo, authOpts);
        return jsonResponse(200, await getInbox(deps.repo, staff, Date.parse(nowIso())), followUpHeaders);
      }

      if ((method === 'GET' || method === 'POST') && path === '/v1/recoveries') {
        const { staff } = await authenticateStaffRequest(event, deps.repo, authOpts);
        const input = method === 'POST' ? parseJsonBody(event, RecoveryActionSchema) : undefined;
        const result = await recoveries(deps.repo, staff, Date.parse(nowIso()), deps.tokenSecret, input,
          event.headers['idempotency-key'] ?? event.headers['Idempotency-Key'], deps.sms);
        return jsonResponse(200, result, followUpHeaders);
      }

      if (method === 'POST' && actionPath) {
        const { staff } = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (event.rawQueryString || Object.keys(event.queryStringParameters ?? {}).length) {
          throw new DomainError('VALIDATION_ERROR', 'Unsupported follow-up query.');
        }
        const result = await saveFollowUp({
          repo: deps.repo, staff, nowMs: Date.parse(nowIso()),
          schoolId: safeDecodePathParam(actionPath[1]!),
          studentId: safeDecodePathParam(actionPath[2]!),
          input: parseJsonBody(event, ReviewActionSchema),
          key: event.headers['idempotency-key'] ?? event.headers['Idempotency-Key'],
        });
        return jsonResponse(200, result, followUpHeaders);
      }

      if (method === 'GET' && followUps) {
        const { staff } = await authenticateStaffRequest(event, deps.repo, authOpts);
        const result = await getFollowUps({
          repo: deps.repo,
          staff,
          event,
          schoolId: safeDecodePathParam(followUps[1]!),
          studentId: followUps[2] === undefined ? undefined : safeDecodePathParam(followUps[2]),
          nowMs: Date.parse(nowIso()),
        });
        return jsonResponse(200, result, followUpHeaders);
      }

      // -----------------------------------------------------------------------
      // Files: POST /v1/files, POST /v1/files/{id}/complete, GET /v1/files/{id}
      // -----------------------------------------------------------------------
      if (method === 'POST' && path === '/v1/files') {
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Only coordinators or approvers can upload files.');
        }
        if (!deps.storage) {
          throw new DomainError('VALIDATION_ERROR', 'Document storage adapter is not configured.');
        }

        const body = parseJsonBody(event, CreateFileSchema);
        const fileId = `file-${randomUUID()}`;
        const ext =
          body.contentType === 'application/pdf'
            ? 'pdf'
            : body.contentType === 'image/jpeg'
              ? 'jpg'
              : 'png';
        const s3Key = `schools/${auth.staff.schoolId}/${body.purpose.toLowerCase()}/${fileId}.${ext}`;
        const file: StoredFileRecord = {
          fileId,
          schoolId: auth.staff.schoolId,
          purpose: body.purpose,
          s3Key,
          contentType: body.contentType,
          status: 'UPLOADING',
          uploadedBySub: auth.cognitoSub,
          createdAt: nowIso(),
        };

        await deps.repo.createFile(file);
        const upload = await deps.storage.createPresignedUpload({
          key: s3Key,
          contentType: body.contentType,
          maxBytes: MAX_UPLOAD_BYTES,
        });

        return jsonResponse(201, { file, upload });
      }

      const fileCompleteMatch = /^\/v1\/files\/([^/]+)\/complete$/.exec(path);
      if (method === 'POST' && fileCompleteMatch) {
        const fileId = safeDecodePathParam(fileCompleteMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Role cannot complete file uploads.');
        }
        if (!deps.storage) {
          throw new DomainError('VALIDATION_ERROR', 'Document storage adapter is not configured.');
        }

        const existing = await deps.repo.getFile(auth.staff.schoolId, fileId);
        if (!existing) {
          throw new DomainError('NOT_FOUND', 'File record not found.');
        }

        if (existing.purpose === 'RECOVERY_ORDER') {
          if (existing.uploadedBySub !== auth.cognitoSub) {
            throw new DomainError('FORBIDDEN', 'Only the uploader can complete this file.');
          }
          if (existing.status === 'READY') return jsonResponse(200, { file: existing });
        }
        const pinned = await deps.storage.inspectAndPinObject({ key: existing.s3Key });
        const validated = validateUploadedDocument(pinned.bytes, existing.contentType);

        const completed: StoredFileRecord = {
          ...existing,
          s3VersionId: pinned.s3VersionId,
          sizeBytes: validated.sizeBytes,
          ...(validated.pageCount !== undefined ? { pageCount: validated.pageCount } : {}),
          status: 'READY',
          completedAt: nowIso(),
        };
        await deps.repo.completeFile(completed);
        return jsonResponse(200, { file: completed });
      }

      const fileGetMatch = /^\/v1\/files\/([^/]+)$/.exec(path);
      if (method === 'GET' && fileGetMatch) {
        const fileId = safeDecodePathParam(fileGetMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Role cannot view uploaded documents.');
        }
        if (!deps.storage) {
          throw new DomainError('VALIDATION_ERROR', 'Document storage adapter is not configured.');
        }

        const file = await deps.repo.getFile(auth.staff.schoolId, fileId);
        if (!file) {
          throw new DomainError('NOT_FOUND', 'File record not found.');
        }
        if (file.status !== 'READY' || !file.s3VersionId) {
          throw new DomainError('VALIDATION_ERROR', 'File upload has not completed validation yet.');
        }

        const preview = await deps.storage.createPresignedPreviewUrl({
          key: file.s3Key,
          versionId: file.s3VersionId,
        });
        return jsonResponse(200, { file, ...preview });
      }

      // -----------------------------------------------------------------------
      // Notices: POST /v1/notices, GET /v1/notices/{id}, PATCH /v1/notices/{id}
      // -----------------------------------------------------------------------
      if (method === 'POST' && path === '/v1/notices') {
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        assertStaffAuthorized(auth.staff, 'notice:upload', {
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
        });

        const body = parseJsonBody(event, StartNoticeSchema);
        const file = await deps.repo.getFile(auth.staff.schoolId, body.fileId);
        if (!file) {
          throw new DomainError('NOT_FOUND', 'Uploaded closure notice file not found.');
        }
        if (file.purpose !== 'CLOSURE_NOTICE') {
          throw new DomainError('VALIDATION_ERROR', 'File purpose must be CLOSURE_NOTICE.');
        }
        if (file.status !== 'READY' || !file.s3VersionId) {
          throw new DomainError('VALIDATION_ERROR', 'Complete file validation before starting OCR.');
        }

        let noticeId = `notice-${randomUUID()}`;
        if (body.retryNoticeId) {
          const existingNotice = await deps.repo.getNotice(auth.staff.schoolId, body.retryNoticeId);
          if (!existingNotice) {
            throw new DomainError('NOT_FOUND', 'Notice to retry was not found.');
          }
          if (existingNotice.status === 'CONFIRMED') {
            throw new DomainError(
              'INVALID_STATE_TRANSITION',
              'Cannot rerun OCR on an already confirmed notice.',
            );
          }
          noticeId = existingNotice.noticeId;
        }

        const attemptId = `att-${randomUUID()}`;
        const ts = nowIso();
        const notice: StoredNoticeRecord = {
          noticeId,
          schoolId: auth.staff.schoolId,
          fileId: file.fileId,
          s3VersionId: file.s3VersionId,
          status: 'PENDING_OCR',
          issuer: 'Pending review',
          orderReference: 'Pending review',
          confirmedDates: [],
          coveredBands: [],
          updatedAt: ts,
          currentAttemptId: attemptId,
        };

        const attempt = {
          attemptId,
          schoolId: auth.staff.schoolId,
          noticeId,
          status: 'PENDING' as const,
          updatedAt: ts,
        };

        // Save attempt BEFORE calling Textract so early callbacks resolve by JobTag
        await deps.repo.saveNoticeAndAttempt(notice, attempt);

        if (deps.textractStarter) {
          const ref = { schoolId: auth.staff.schoolId, noticeId, attemptId };
          let jobId: string | undefined;
          try {
            ({ jobId } = await deps.textractStarter.startTextDetection({
              key: file.s3Key,
              versionId: file.s3VersionId,
              attempt: ref,
            }));
          } catch (err) {
            // Reading is only a convenience: a digital PDF still has its own text, and the
            // coordinator can always type the details in.
            const errorName = logUnexpectedError('Textract did not start', requestId, err);
            const pinned =
              file.contentType === 'application/pdf' && deps.storage
                ? await deps.storage.inspectAndPinObject({ key: file.s3Key }).catch(() => null)
                : null;
            const suggestions =
              pinned && pinned.s3VersionId === file.s3VersionId
                ? await suggestFromPdfText(pinned.bytes)
                : null;
            await deps.repo.applyOcrResult({
              ...ref,
              jobId: suggestions ? 'pdf-text' : 'not-started',
              status: suggestions ? 'SUCCEEDED' : 'FAILED',
              ...(suggestions ? { suggestions } : {}),
              errorCode: `TEXTRACT_NOT_STARTED:${errorName}`,
              nowUtc: nowIso(),
            });
          }
          const latestAttempt = await deps.repo.getOcrAttempt(auth.staff.schoolId, noticeId, attemptId);
          if (jobId && latestAttempt && latestAttempt.status === 'PENDING' && !latestAttempt.jobId) {
            await deps.repo.saveNoticeAndAttempt(
              (await deps.repo.getNotice(auth.staff.schoolId, noticeId)) ?? notice,
              { ...latestAttempt, jobId },
            );
          }
        }

        const latestNotice = (await deps.repo.getNotice(auth.staff.schoolId, noticeId)) ?? notice;
        const latestAttempt = await deps.repo.getOcrAttempt(auth.staff.schoolId, noticeId, attemptId);
        return jsonResponse(202, { notice: latestNotice, attempt: latestAttempt });
      }

      const schoolNoticesMatch = /^\/v1\/schools\/([^/]+)\/notices$/.exec(path);
      if (method === 'GET' && schoolNoticesMatch) {
        const schoolId = safeDecodePathParam(schoolNoticesMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.schoolId !== schoolId) {
          throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
        }
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Role cannot list closure notices.');
        }
        const items = await deps.repo.listNoticesBySchool(schoolId);
        return jsonResponse(200, { items });
      }

      const noticeByIdMatch = /^\/v1\/notices\/([^/]+)$/.exec(path);
      if (noticeByIdMatch && method === 'GET') {
        const noticeId = safeDecodePathParam(noticeByIdMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Role cannot view notices.');
        }
        const notice = await deps.repo.getNotice(auth.staff.schoolId, noticeId);
        if (!notice) {
          throw new DomainError('NOT_FOUND', 'Notice not found.');
        }
        const attempt = notice.currentAttemptId
          ? await deps.repo.getOcrAttempt(auth.staff.schoolId, notice.noticeId, notice.currentAttemptId)
          : null;
        return jsonResponse(200, { notice, attempt });
      }

      if (noticeByIdMatch && method === 'PATCH') {
        const noticeId = safeDecodePathParam(noticeByIdMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        assertStaffAuthorized(auth.staff, 'notice:verify', {
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
        });

        const existing = await deps.repo.getNotice(auth.staff.schoolId, noticeId);
        if (!existing) {
          throw new DomainError('NOT_FOUND', 'Notice not found.');
        }

        const body = parseJsonBody(event, PatchNoticeSchema);
        const ts = nowIso();
        const confirmedDates = normalizeExplicitDates(body.confirmedDates);
        const coveredBands = [...new Set(body.coveredBands)];

        const updated: StoredNoticeRecord = {
          ...existing,
          issuer: body.issuer,
          orderReference: body.orderReference,
          confirmedDates,
          coveredBands,
          ...(body.closureCause ? { closureCause: body.closureCause } : {}),
          status: body.confirm ? 'CONFIRMED' : existing.status,
          updatedAt: ts,
          ...(body.confirm ? { confirmedAt: ts, confirmedBySub: auth.cognitoSub } : {}),
        };

        await deps.repo.saveNoticeAndAttempt(updated);
        return jsonResponse(200, { notice: updated });
      }

      // -----------------------------------------------------------------------
      // Approvals: POST /v1/approvals, PATCH /v1/approvals/{id}, GET /v1/schools/{id}/approvals
      // -----------------------------------------------------------------------
      if (method === 'POST' && path === '/v1/approvals') {
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Role cannot attach approval orders.');
        }

        const body = parseJsonBody(event, CreateApprovalSchema);
        const file = await deps.repo.getFile(auth.staff.schoolId, body.fileId);
        if (!file) {
          throw new DomainError('NOT_FOUND', 'Approval order file not found.');
        }
        if (file.purpose !== 'APPROVAL_ORDER') {
          throw new DomainError('VALIDATION_ERROR', 'File purpose must be APPROVAL_ORDER.');
        }
        if (file.status !== 'READY' || !file.s3VersionId) {
          throw new DomainError('VALIDATION_ERROR', 'Complete file validation before creating approval record.');
        }

        const approval = {
          approvalId: `approval-${randomUUID()}`,
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
          fileId: file.fileId,
          s3VersionId: file.s3VersionId,
          status: 'PENDING' as const,
          issuer: body.issuer,
          orderReference: body.orderReference,
          approvedDates: normalizeExplicitDates(body.approvedDates),
          approvedBands: [...new Set(body.approvedBands)],
        };

        await deps.repo.saveApprovalOrder(approval);
        return jsonResponse(201, { approval });
      }

      const approvalByIdMatch = /^\/v1\/approvals\/([^/]+)$/.exec(path);
      if (approvalByIdMatch && method === 'PATCH') {
        const approvalId = safeDecodePathParam(approvalByIdMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.role !== 'APPROVER') {
          throw new DomainError(
            'INSUFFICIENT_AUTHORITY',
            'Only a district approver can verify or reject an approval order.',
          );
        }

        const existing = await deps.repo.getApprovalOrder(auth.staff.schoolId, approvalId);
        if (!existing) {
          throw new DomainError('NOT_FOUND', 'Approval order not found.');
        }

        const body = parseJsonBody(event, VerifyApprovalSchema);
        const updated = {
          ...existing,
          status: body.status,
          verifiedAt: nowIso(),
          verifiedBySub: auth.cognitoSub,
        };
        await deps.repo.saveApprovalOrder(updated);
        return jsonResponse(200, { approval: updated });
      }

      const schoolApprovalsMatch = /^\/v1\/schools\/([^/]+)\/approvals$/.exec(path);
      if (method === 'GET' && schoolApprovalsMatch) {
        const schoolId = safeDecodePathParam(schoolApprovalsMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.schoolId !== schoolId) {
          throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
        }
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError('INSUFFICIENT_AUTHORITY', 'Role cannot view approval orders.');
        }
        const items = await deps.repo.listApprovalsBySchool(schoolId);
        return jsonResponse(200, { items });
      }

      // -----------------------------------------------------------------------
      // Campaigns: list, draft (POST/PATCH), read (GET), and actions
      // -----------------------------------------------------------------------
      const campaignsMatch = /^\/v1\/schools\/([^/]+)\/campaigns$/.exec(path);
      if (method === 'GET' && campaignsMatch) {
        const schoolId = safeDecodePathParam(campaignsMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.schoolId !== schoolId) {
          throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
        }

        const rawLimit = event.queryStringParameters?.['limit'];
        const limit = rawLimit ? Number(rawLimit) : undefined;
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) {
          throw new DomainError(
            'VALIDATION_ERROR',
            'Query parameter "limit" must be an integer between 1 and 50.',
          );
        }

        const cursor = event.queryStringParameters?.['cursor'] ?? null;
        const page = await deps.repo.listCampaignsBySchool(schoolId, {
          ...(limit !== undefined ? { limit } : {}),
          cursor,
        });

        const items =
          auth.staff.role === 'OPERATOR'
            ? page.items.filter(
                (c) =>
                  c.state === 'PUBLISHED' &&
                  Boolean(auth.staff.pickupSiteId) &&
                  c.pickupSite.siteId === auth.staff.pickupSiteId,
              )
            : page.items;

        return jsonResponse(200, { items, nextCursor: page.nextCursor });
      }

      if (method === 'POST' && path === '/v1/campaigns') {
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        assertStaffAuthorized(auth.staff, 'campaign:draft', {
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
        });

        const body = parseJsonBody(event, DraftCampaignSchema);
        const { campaign, excludedRoster, snapshotBytes } = await buildCampaignDraft({
          repo: deps.repo,
          schoolId: auth.staff.schoolId,
          campaignId: `camp-${randomUUID()}`,
          version: 1,
          body,
        });

        const ts = nowIso();
        await deps.repo.saveCampaign(campaign, ts);
        return jsonResponse(201, { campaign, excludedRoster, snapshotBytes });
      }

      const campaignByIdMatch = /^\/v1\/campaigns\/([^/]+)$/.exec(path);
      if (campaignByIdMatch && method === 'GET') {
        const campaignId = safeDecodePathParam(campaignByIdMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        const campaign = await deps.repo.getCampaign(campaignId);
        if (!campaign || campaign.schoolId !== auth.staff.schoolId) {
          throw new DomainError('NOT_FOUND', 'Campaign not found.');
        }

        if (auth.staff.role === 'OPERATOR') {
          if (
            campaign.state !== 'PUBLISHED' ||
            campaign.pickupSite.siteId !== auth.staff.pickupSiteId
          ) {
            throw new DomainError('FORBIDDEN', 'Operator is not authorised to view this campaign.');
          }
        }

        const [notice, approval, audit] = await Promise.all([
          campaign.snapshot
            ? deps.repo.getNotice(campaign.schoolId, campaign.snapshot.noticeId)
            : Promise.resolve(null),
          campaign.snapshot
            ? deps.repo.getApprovalOrder(campaign.schoolId, campaign.snapshot.approvalId)
            : Promise.resolve(null),
          deps.repo.listAuditEvents(campaign.campaignId),
        ]);

        return jsonResponse(200, { campaign, notice, approval, audit });
      }

      if (campaignByIdMatch && method === 'PATCH') {
        const campaignId = safeDecodePathParam(campaignByIdMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        assertStaffAuthorized(auth.staff, 'campaign:draft', {
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
        });

        const existing = await deps.repo.getCampaign(campaignId);
        if (!existing || existing.schoolId !== auth.staff.schoolId) {
          throw new DomainError('NOT_FOUND', 'Campaign not found.');
        }
        if (existing.state !== 'DRAFT') {
          throw new DomainError(
            'INVALID_STATE_TRANSITION',
            `Cannot edit campaign while in state ${existing.state}.`,
          );
        }

        const body = parseJsonBody(event, DraftCampaignSchema);
        if (body.expectedVersion !== undefined) {
          assertExpectedVersion(existing.version, body.expectedVersion);
        }

        const { campaign, excludedRoster, snapshotBytes } = await buildCampaignDraft({
          repo: deps.repo,
          schoolId: auth.staff.schoolId,
          campaignId: existing.campaignId,
          version: existing.version + 1,
          body,
        });

        await deps.repo.updateDraftCampaign({ campaign, expectedVersion: existing.version });
        return jsonResponse(200, { campaign, excludedRoster, snapshotBytes });
      }

      const actionMatch = /^\/v1\/campaigns\/([^/]+)\/actions\/([^/]+)$/.exec(path);
      if (actionMatch && method === 'POST') {
        const campaignId = safeDecodePathParam(actionMatch[1]!);
        const action = safeDecodePathParam(actionMatch[2]!);

        if (
          action !== 'submit' &&
          action !== 'return' &&
          action !== 'approve' &&
          action !== 'cancel' &&
          action !== 'close' &&
          action !== 'publish'
        ) {
          throw new DomainError('NOT_FOUND', `Unsupported campaign action: ${action}`);
        }

        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        const existing = await deps.repo.getCampaign(campaignId);
        if (!existing || existing.schoolId !== auth.staff.schoolId) {
          throw new DomainError('NOT_FOUND', 'Campaign not found.');
        }

        const body = parseJsonBody(event, CampaignActionSchema);
        const ts = nowIso();

        const [notice, approval] =
          action === 'approve' && existing.snapshot
            ? await Promise.all([
                deps.repo.getNotice(existing.schoolId, existing.snapshot.noticeId),
                deps.repo.getApprovalOrder(existing.schoolId, existing.snapshot.approvalId),
              ])
            : [null, null];

        const result = transitionCampaign({
          campaign: existing,
          actor: auth.staff,
          action,
          expectedVersion: body.expectedVersion,
          nowUtc: ts,
          ...(body.reason !== undefined ? { reason: body.reason } : {}),
          ...(notice ? { notice } : {}),
          ...(approval ? { approval } : {}),
        });

        const audit = {
          auditId: `aud-${randomUUID()}`,
          campaignId: existing.campaignId,
          action,
          actorSub: auth.cognitoSub,
          version: result.campaign.version,
          timestamp: ts,
          ...(body.reason ? { reason: body.reason } : {}),
        };

        if (action === 'publish') {
          if (result.idempotentReplay) {
            return jsonResponse(200, {
              campaign: result.campaign,
              idempotentReplay: true,
              releaseReservedDates: false,
            });
          }

          if (!deps.tokenSecret) {
            throw new DomainError('VALIDATION_ERROR', 'Token signing secret adapter is not configured.');
          }
          if (!result.campaign.snapshot) {
            throw new DomainError('VALIDATION_ERROR', 'Approved campaign snapshot is missing.');
          }

          const secret = await deps.tokenSecret.getSigningSecret();
          const generated = generateCampaignPassEntries({
            secret,
            campaignId: existing.campaignId,
            allocations: result.campaign.snapshot.allocations,
          });

          const passes: PassRecord[] = generated.map((entry) => ({
            campaignId: existing.campaignId,
            codeDigest: entry.codeDigest,
            studentId: entry.allocation.studentId,
            studentRef: entry.allocation.studentRef,
            grade: entry.allocation.grade,
            band: entry.allocation.band,
            grainGrams: entry.allocation.grainGrams,
            materialCostPaise: entry.allocation.materialCostPaise,
            state: 'ISSUED',
            derivationCounter: entry.derivationCounter,
          }));

          const pubResult = await deps.repo.publishCampaignWithPasses({
            campaign: { ...result.campaign, stockBacked: true },
            expectedVersion: body.expectedVersion,
            passes,
            stock: {
              schoolId: existing.schoolId, siteId: existing.pickupSite.siteId, kind: 'reserve',
              grams: result.campaign.snapshot.totalPlannedGrainGrams,
            },
            audit,
          });

          return jsonResponse(200, {
            campaign: pubResult.campaign,
            idempotentReplay: pubResult.idempotentReplay,
            releaseReservedDates: false,
          });
        }

        if (action === 'approve') {
          await deps.repo.approveCampaignWithDateReservations({
            campaign: result.campaign,
            expectedVersion: body.expectedVersion,
            datesToReserve: result.campaign.snapshot?.approvedWorkingDates ?? [],
            audit,
          });
        } else {
          const remaining = (existing.snapshot?.totalPlannedGrainGrams ?? 0) - existing.collectedGrainGrams;
          await deps.repo.transitionCampaignWithAudit({
            campaign: result.campaign,
            expectedVersion: body.expectedVersion,
            audit,
            ...(existing.stockBacked && existing.state === 'PUBLISHED' && remaining > 0 &&
              (action === 'close' || action === 'cancel')
              ? { stock: { schoolId: existing.schoolId, siteId: existing.pickupSite.siteId, kind: 'release', grams: remaining } }
              : {}),
            ...(result.releaseReservedDates && result.campaign.snapshot
              ? { datesToRelease: result.campaign.snapshot.approvedWorkingDates }
              : {}),
          });
        }

        return jsonResponse(200, {
          campaign: result.campaign,
          releaseReservedDates: result.releaseReservedDates,
        });
      }

      const passesMatch = /^\/v1\/campaigns\/([^/]+)\/passes$/.exec(path);
      if (passesMatch && method === 'GET') {
        const campaignId = safeDecodePathParam(passesMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        assertStaffAuthorized(auth.staff, 'campaign:passes:list', {
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
        });

        const campaign = await deps.repo.getCampaign(campaignId);
        if (!campaign || campaign.schoolId !== auth.staff.schoolId) {
          throw new DomainError('NOT_FOUND', 'Campaign not found.');
        }
        if (campaign.state !== 'PUBLISHED') {
          throw new DomainError(
            'INVALID_STATE_TRANSITION',
            'Delivery previews are only available for published campaigns.',
          );
        }
        if (!deps.tokenSecret) {
          throw new DomainError('VALIDATION_ERROR', 'Token signing secret adapter is not configured.');
        }

        const secret = await deps.tokenSecret.getSigningSecret();
        const passes = await deps.repo.listCampaignPasses(campaign.campaignId);

        const rawLimit = event.queryStringParameters?.['limit'];
        const limit = rawLimit ? Number(rawLimit) : 20;
        if (!Number.isInteger(limit) || limit < 1 || limit > 80) {
          throw new DomainError('VALIDATION_ERROR', 'limit must be an integer between 1 and 80.');
        }
        const rawOffset = event.queryStringParameters?.['cursor'];
        const offset = rawOffset ? Number(rawOffset) : 0;
        if (!Number.isInteger(offset) || offset < 0) {
          throw new DomainError('VALIDATION_ERROR', 'Invalid pagination cursor.');
        }

        const slice = passes.slice(offset, offset + limit);
        const previews = slice.map((pass) => {
          const code = derivePickupCode({
            secret,
            campaignId: campaign.campaignId,
            studentId: pass.studentId,
            counter: pass.derivationCounter,
          });
          const { token, expiresAtEpochSeconds } = signFamilyToken({
            secret,
            campaignId: campaign.campaignId,
            codeDigest: pass.codeDigest,
            pickupWindowEndsAtIso: campaign.pickupWindow.endsAt,
          });
          const messages = composeFamilyMessages({
            status: computeFamilyPassStatus(pass.state, campaign.state, campaign.pickupWindow),
            grainGrams: pass.grainGrams,
            pickupSite: campaign.pickupSite,
            pickupWindow: campaign.pickupWindow,
            pickupCode: code,
          });

          return {
            previewLabel: 'Demo delivery preview',
            studentRef: pass.studentRef,
            grade: pass.grade,
            band: pass.band,
            grainGrams: pass.grainGrams,
            materialCostPaise: pass.materialCostPaise,
            state: pass.state,
            passPath: `/pass#${token}`,
            groupedCode: formatGroupedCode(code),
            expiresAt: new Date(expiresAtEpochSeconds * 1000).toISOString(),
            englishMessage: messages.englishText,
            hindiMessage: messages.hindiText,
          };
        });

        const nextCursor = offset + slice.length < passes.length ? String(offset + slice.length) : null;
        return jsonResponse(200, { items: previews, nextCursor, total: passes.length });
      }

      // -----------------------------------------------------------------------
      // Pickup station: POST /v1/campaigns/{id}/pickup/lookup & /redeem
      // -----------------------------------------------------------------------
      const pickupMatch = /^\/v1\/campaigns\/([^/]+)\/pickup\/(lookup|redeem)$/.exec(path);
      if (pickupMatch && method === 'POST') {
        const campaignId = safeDecodePathParam(pickupMatch[1]!);
        const mode = pickupMatch[2]!;
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        const campaign = await deps.repo.getCampaign(campaignId);

        if (!campaign || campaign.schoolId !== auth.staff.schoolId) {
          throw new DomainError('NOT_FOUND', 'Campaign not found.');
        }

        assertStaffAuthorized(auth.staff, mode === 'lookup' ? 'pickup:lookup' : 'pickup:redeem', {
          districtId: campaign.districtId,
          schoolId: campaign.schoolId,
          pickupSiteId: campaign.pickupSite.siteId,
        });

        if (!deps.tokenSecret) {
          throw new DomainError('VALIDATION_ERROR', 'Token signing secret adapter is not configured.');
        }

        const tsIso = nowIso();
        const utcMinute = tsIso.slice(0, 16); // YYYY-MM-DDTHH:MM
        await deps.repo.incrementOperatorRateLimit(
          auth.cognitoSub,
          utcMinute,
          OPERATOR_RATE_LIMIT_PER_MINUTE,
        );

        const body = parseJsonBody(event, PickupCodeRequestSchema);
        const code = normalizeAndValidatePickupCode(body.code);
        const secret = await deps.tokenSecret.getSigningSecret();
        const codeDigest = computeCodeDigest({
          secret,
          campaignId: campaign.campaignId,
          code,
        });

        const nowMs = Date.parse(tsIso);
        const startsAtMs = Date.parse(campaign.pickupWindow.startsAt);
        const endsAtMs = Date.parse(campaign.pickupWindow.endsAt);
        const withinWindow = nowMs >= startsAtMs && nowMs < endsAtMs;

        if (mode === 'lookup') {
          const pass = await deps.repo.getPassByDigest(campaign.campaignId, codeDigest);
          if (!pass) {
            throw new DomainError('NOT_FOUND', 'Pickup code not found in this campaign.');
          }

          const status = computeFamilyPassStatus(
            pass.state,
            campaign.state,
            campaign.pickupWindow,
            nowMs,
          );
          const canRedeem =
            campaign.state === 'PUBLISHED' && pass.state === 'ISSUED' && withinWindow;

          return jsonResponse(200, {
            status,
            studentRef: pass.studentRef,
            grade: pass.grade,
            band: pass.band,
            grainGrams: pass.grainGrams,
            materialCostPaise: pass.materialCostPaise,
            canRedeem,
            ...(pass.receipt ? { receipt: pass.receipt } : {}),
          });
        }

        // mode === 'redeem'
        const idempotencyKey =
          event.headers['idempotency-key'] ?? event.headers['Idempotency-Key'];
        if (
          typeof idempotencyKey !== 'string' ||
          idempotencyKey.trim().length < 8 ||
          idempotencyKey.trim().length > 128
        ) {
          throw new DomainError('VALIDATION_ERROR', 'A valid Idempotency-Key header is required.', [
            { field: 'Idempotency-Key', message: 'Provide a unique Idempotency-Key header.' },
          ]);
        }

        if (campaign.state !== 'PUBLISHED') {
          throw new DomainError('PICKUP_WINDOW_CLOSED', 'Campaign is not published for pickup.');
        }
        if (!withinWindow) {
          throw new DomainError(
            'PICKUP_WINDOW_CLOSED',
            nowMs < startsAtMs
              ? 'Pickup window has not opened yet.'
              : 'Pickup window has already closed.',
          );
        }

        const pass = await deps.repo.getPassByDigest(campaign.campaignId, codeDigest);
        if (!pass) {
          throw new DomainError('NOT_FOUND', 'Pickup code not found in this campaign.');
        }

        const receipt = {
          receiptId: `rcpt-${randomUUID().slice(0, 8).toUpperCase()}`,
          collectedAt: tsIso,
          collectedBySub: auth.cognitoSub,
          grainGrams: pass.grainGrams,
        };

        const result = await deps.repo.redeemPassTransaction({
          ...(deps.sms ? { sms: newJob(deps.sms.mode, 'campaign', campaign.schoolId, pass, campaign.pickupSite, receipt) } : {}),
          campaignId: campaign.campaignId,
          codeDigest,
          operatorSub: auth.cognitoSub,
          idempotencyKey: idempotencyKey.trim(),
          receipt,
          audit: {
            auditId: `aud-${randomUUID()}`,
            campaignId: campaign.campaignId,
            action: 'pickup:redeem',
            actorSub: auth.cognitoSub,
            version: campaign.version,
            timestamp: tsIso,
          },
          nowUtc: tsIso,
          ...(campaign.stockBacked ? { stock: {
            schoolId: campaign.schoolId, siteId: campaign.pickupSite.siteId, kind: 'collect', grams: pass.grainGrams,
          } } : {}),
        });

        return jsonResponse(200, {
          receipt: result.receipt,
          idempotentReplay: result.idempotentReplay,
        });
      }

      // -----------------------------------------------------------------------
      // Reconciliation report: GET /v1/campaigns/{id}/report?format=json|csv
      // -----------------------------------------------------------------------
      const reportMatch = /^\/v1\/campaigns\/([^/]+)\/report$/.exec(path);
      if (reportMatch && method === 'GET') {
        const campaignId = safeDecodePathParam(reportMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        assertStaffAuthorized(auth.staff, 'report:view', {
          districtId: auth.staff.districtId,
          schoolId: auth.staff.schoolId,
        });

        const format = event.queryStringParameters?.['format'] ?? 'json';
        if (format !== 'json' && format !== 'csv') {
          throw new DomainError('VALIDATION_ERROR', 'Report format must be "json" or "csv".');
        }

        const report = await buildConsistentCampaignReport({
          repo: deps.repo,
          campaignId,
          schoolId: auth.staff.schoolId,
          nowMs: Date.parse(nowIso()),
        });

        if (format === 'csv') {
          const safeId = campaignId.replace(/[^A-Za-z0-9_-]/g, '_');
          return {
            statusCode: 200,
            headers: {
              'content-type': 'text/csv; charset=utf-8',
              'content-disposition': `attachment; filename="poshanpass-report-${safeId}.csv"`,
              'cache-control': 'no-store',
            },
            body: formatReportCsv(report),
          };
        }

        return jsonResponse(200, report);
      }

      const rosterMatch = /^\/v1\/schools\/([^/]+)\/roster$/.exec(path);
      if (method === 'GET' && rosterMatch) {
        const schoolId = safeDecodePathParam(rosterMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, authOpts);
        if (auth.staff.schoolId !== schoolId) {
          throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
        }
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError(
            'INSUFFICIENT_AUTHORITY',
            `Role ${auth.staff.role} is not authorised to access school roster.`,
          );
        }
        const entries = await deps.repo.listRoster(schoolId);
        return jsonResponse(200, { items: entries });
      }

      throw new DomainError('NOT_FOUND', `Route ${method} ${path} not found.`);
    } catch (err) {
      const mapped = toApiError(err, requestId);
      if (mapped.statusCode === 500) logUnexpectedError('Unexpected API error', requestId, err);
      return errorResponse(mapped.statusCode, mapped.body, followUpHeaders);
    }
  };
}

async function buildCampaignDraft(params: {
  repo: PoshanPassRepository;
  schoolId: string;
  campaignId: string;
  version: number;
  body: z.infer<typeof DraftCampaignSchema>;
}): Promise<{
  campaign: Campaign;
  excludedRoster: ReturnType<typeof calculateCampaignAllocation>['excludedRoster'];
  snapshotBytes: number;
}> {
  const school = await params.repo.getSchool(params.schoolId);
  if (!school) {
    throw new DomainError('NOT_FOUND', 'School record not found.');
  }

  const pickupSite = school.pickupSites.find((s) => s.siteId === params.body.pickupSiteId);
  if (!pickupSite) {
    throw new DomainError('VALIDATION_ERROR', 'Selected pickup site does not belong to school.', [
      { field: 'pickupSiteId', message: 'Invalid pickup site.' },
    ]);
  }

  const [roster, notice, approval, policy] = await Promise.all([
    params.repo.listRoster(params.schoolId),
    params.repo.getNotice(params.schoolId, params.body.noticeId),
    params.repo.getApprovalOrder(params.schoolId, params.body.approvalId),
    params.repo.getPolicy(params.body.policyJurisdiction, params.body.policyVersion),
  ]);

  if (!notice) {
    throw new DomainError('NOT_FOUND', 'Closure notice not found.');
  }
  if (!approval) {
    throw new DomainError('NOT_FOUND', 'Approval order not found.');
  }
  if (!policy) {
    throw new DomainError('NOT_FOUND', 'Policy version not found.');
  }

  const calc = calculateCampaignAllocation({
    school,
    roster,
    notice,
    approval,
    policy,
    selectedDates: params.body.selectedDates,
    selectedBands: params.body.selectedBands,
    allowPendingApproval: true,
  });

  const campaign: Campaign = {
    campaignId: params.campaignId,
    schoolId: school.schoolId,
    districtId: school.districtId,
    state: 'DRAFT',
    version: params.version,
    pickupSite,
    pickupWindow: params.body.pickupWindow,
    snapshot: calc.snapshot,
    issuedCount: 0,
    collectedCount: 0,
    collectedGrainGrams: 0,
  };

  return {
    campaign,
    excludedRoster: calc.excludedRoster,
    snapshotBytes: calc.snapshotBytes,
  };
}

const FamilyTokenRequestSchema = z.object({
  token: z.string().min(1),
});

export interface FamilyHandlerDeps {
  repo: PoshanPassRepository;
  tokenSecret: TokenSecretPort;
  audio?: AudioSynthesisPort;
  nowMs?: () => number;
}

/**
 * Creates the public family HTTP API handler with constant-time token verification,
 * Cache-Control: no-store, and Hindi Polly audio synthesis.
 */
export function createFamilyHttpHandler(deps: FamilyHandlerDeps) {
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const requestId = event.requestContext.requestId || 'local-req';
    const { method, path } = getMethodAndPath(event);
    const noStoreHeaders = { 'cache-control': 'no-store' };

    try {
      if (method === 'POST' && (path === '/v1/family/pass' || path === '/v1/family/audio')) {
        const body = parseJsonBody(event, FamilyTokenRequestSchema);
        const secret = await deps.tokenSecret.getSigningSecret();
        const currentMs = nowMs();

        // Verify signature before any database lookup
        const claims = verifyFamilyToken({
          secret,
          token: body.token,
          nowEpochSeconds: Math.floor(currentMs / 1000),
        });

        const recovery = claims.cid.startsWith('recovery:');
        const [campaign, pass] = recovery ? await recoveryFamilyPass(deps.repo, claims) : await Promise.all([
          deps.repo.getCampaign(claims.cid),
          deps.repo.getPassByDigest(claims.cid, claims.pid),
        ]);

        if (!campaign || !pass) {
          throw new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.');
        }

        const status = computeFamilyPassStatus(
          pass.state,
          campaign.state,
          campaign.pickupWindow,
          currentMs,
        );

        if (status === 'UNAVAILABLE') {
          throw new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.');
        }

        const showCode = status === 'OPEN' || status === 'UPCOMING';
        const pickupCode = showCode
          ? derivePickupCode({
              secret,
              campaignId: campaign.campaignId,
              studentId: pass.studentId,
              counter: pass.derivationCounter,
            })
          : undefined;

        const messages = composeFamilyMessages({
          status,
          grainGrams: pass.grainGrams,
          pickupSite: campaign.pickupSite,
          pickupWindow: campaign.pickupWindow,
          ...(pickupCode !== undefined ? { pickupCode } : {}),
        });

        if (path === '/v1/family/pass') {
          return jsonResponse(
            200,
            {
              status,
              grainGrams: pass.grainGrams,
              materialCostPaise: pass.materialCostPaise,
              band: pass.band,
              ...(recovery ? { recoveryRef: claims.cid.split(':')[2]!.slice(0, 8).toUpperCase() } : {}),
              approvedDates: campaign.snapshot?.approvedWorkingDates ?? [],
              pickupSite: campaign.pickupSite,
              pickupWindow: campaign.pickupWindow,
              ...(pickupCode !== undefined ? { pickupCode } : {}),
              ...(pass.receipt && status === 'COLLECTED' ? {
                receipt: recovery ? { receiptId: pass.receipt.receiptId, collectedAt: pass.receipt.collectedAt, grainGrams: pass.receipt.grainGrams } : pass.receipt,
              } : {}),
              englishText: messages.englishText,
              hindiText: messages.hindiText,
            },
            noStoreHeaders,
          );
        }

        // POST /v1/family/audio
        if (!deps.audio) {
          throw new DomainError('VALIDATION_ERROR', 'Audio synthesis service is unavailable.');
        }

        const audioResult = await deps.audio.synthesizeHindiSpeech({
          templateVersion: TEMPLATE_VERSION,
          text: messages.hindiAudioScript,
        });

        return jsonResponse(
          200,
          {
            ...audioResult,
            hindiText: messages.hindiText,
          },
          noStoreHeaders,
        );
      }

      throw new DomainError('NOT_FOUND', `Route ${method} ${path} not found.`);
    } catch (err) {
      const mapped = toApiError(err, requestId);
      if (mapped.statusCode === 500) logUnexpectedError('Unexpected API error', requestId, err);
      return errorResponse(mapped.statusCode, mapped.body, noStoreHeaders);
    }
  };
}
