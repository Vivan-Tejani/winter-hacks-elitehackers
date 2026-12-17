import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  createStaffHttpHandler,
  MAX_UPLOAD_BYTES,
  MemoryDocumentStorage,
  MemoryPoshanPassRepository,
  MemoryTextractStarter,
  REQUIRED_STAFF_SCOPE,
  seedFixturesIntoRepository,
  validateUploadedDocument,
} from '../src/index.js';

function makeStaffEvent(
  method: string,
  path: string,
  sub: string,
  body?: unknown,
): APIGatewayProxyEventV2 {
  const requestContext: APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: { jwt: { claims: Record<string, unknown>; scopes: string[] } };
  } = {
    accountId: '123456789012',
    apiId: 'api-id',
    domainName: 'api.example.com',
    domainPrefix: 'api',
    http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'vitest' },
    requestId: 'req-p4',
    routeKey: '$default',
    stage: '$default',
    time: '2026-12-18T00:00:00Z',
    timeEpoch: 1,
    authorizer: {
      jwt: { claims: { sub }, scopes: [REQUIRED_STAFF_SCOPE] },
    },
  };

  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    requestContext,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    isBase64Encoded: false,
  };
}

function makeFakePdf(pages: number, extraContent = ''): Uint8Array {
  const pageBlocks = Array.from({ length: pages }, (_, i) => `${i + 1} 0 obj\n<< /Type /Page >>\nendobj`).join('\n');
  return Buffer.from(`%PDF-1.4\n100 0 obj\n<< /Type /Pages /Count ${pages} >>\nendobj\n${pageBlocks}\n${extraContent}\n%%EOF`, 'utf8');
}

describe('Phase 4 upload validation, OCR review, approval, and date reservations', () => {
  it('validates PDF/JPEG/PNG magic bytes, 10MB ceiling, encryption, and 10-page limit', () => {
    expect(validateUploadedDocument(makeFakePdf(2), 'application/pdf')).toMatchObject({
      pageCount: 2,
    });
    expect(validateUploadedDocument(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBeTruthy();
    expect(
      validateUploadedDocument(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        'image/png',
      ),
    ).toBeTruthy();

    expect(() => validateUploadedDocument(new Uint8Array(0), 'application/pdf')).toThrow(/empty/);
    expect(() =>
      validateUploadedDocument(new Uint8Array(MAX_UPLOAD_BYTES + 1), 'image/png'),
    ).toThrow(/10 MB/);
    expect(() =>
      validateUploadedDocument(Buffer.from('not a pdf'), 'application/pdf'),
    ).toThrow(/PDF header/);
    expect(() =>
      validateUploadedDocument(makeFakePdf(1, '/Encrypt 5 0 R'), 'application/pdf'),
    ).toThrow(/Password-protected/);
    expect(() => validateUploadedDocument(makeFakePdf(11), 'application/pdf')).toThrow(
      /maximum of 10 pages/,
    );
  });

  it('runs upload -> OCR -> manual/verified review -> approval -> date reservation & overlap conflict', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    const storage = new MemoryDocumentStorage();
    const textractStarter = new MemoryTextractStarter(repo, storage);
    const handler = createStaffHttpHandler({ repo, storage, textractStarter });

    const coordSub = 'demo-sub-coordinator-01';
    const approverSub = 'demo-sub-approver-01';

    // 1. Upload bilingual closure notice (PDF bytes carrying the fixture text)
    const bilingualText = readFileSync(
      resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-en-hi.txt'),
      'utf8',
    );
    const noticePdf = makeFakePdf(1, bilingualText);

    const createFile1 = await handler(
      makeStaffEvent('POST', '/v1/files', coordSub, {
        purpose: 'CLOSURE_NOTICE',
        contentType: 'application/pdf',
      }),
    );
    expect(createFile1.statusCode).toBe(201);
    const file1 = JSON.parse(createFile1.body!).file as { fileId: string; s3Key: string };
    storage.putObject(file1.s3Key, noticePdf);

    // Must complete validation before starting OCR
    const prematureNotice = await handler(
      makeStaffEvent('POST', '/v1/notices', coordSub, { fileId: file1.fileId }),
    );
    expect(prematureNotice.statusCode).toBe(400);

    const complete1 = await handler(
      makeStaffEvent('POST', `/v1/files/${file1.fileId}/complete`, coordSub),
    );
    expect(complete1.statusCode).toBe(200);
    expect(JSON.parse(complete1.body!).file.s3VersionId).toBeTruthy();

    // Start OCR -> MemoryTextractStarter extracts suggestions
    const startedNotice = await handler(
      makeStaffEvent('POST', '/v1/notices', coordSub, { fileId: file1.fileId }),
    );
    expect(startedNotice.statusCode).toBe(202);
    const notice1 = JSON.parse(startedNotice.body!).notice as {
      noticeId: string;
      status: string;
      suggestions: { suggestedDates: string[] };
    };
    expect(notice1.status).toBe('OCR_READY');
    expect(notice1.suggestions.suggestedDates).toEqual(['2026-01-19', '2026-01-20', '2026-01-21']);

    // Coordinator confirms notice
    const confirmedNoticeRes = await handler(
      makeStaffEvent('PATCH', `/v1/notices/${notice1.noticeId}`, coordSub, {
        issuer: 'Office of the Fictional District Education Officer',
        orderReference: 'DEMO/WINTER/CLOSURE/2026-01',
        confirmedDates: ['2026-01-19', '2026-01-20', '2026-01-21'],
        coveredBands: ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'],
        confirm: true,
      }),
    );
    expect(confirmedNoticeRes.statusCode).toBe(200);
    expect(JSON.parse(confirmedNoticeRes.body!).notice.status).toBe('CONFIRMED');

    // 2. Upload Gurmukhi notice -> requires manual review and still confirms cleanly
    const gurmukhiText = readFileSync(
      resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-gurmukhi.txt'),
      'utf8',
    );
    const createGurmukhi = await handler(
      makeStaffEvent('POST', '/v1/files', coordSub, {
        purpose: 'CLOSURE_NOTICE',
        contentType: 'application/pdf',
      }),
    );
    const fileG = JSON.parse(createGurmukhi.body!).file as { fileId: string; s3Key: string };
    storage.putObject(fileG.s3Key, makeFakePdf(1, gurmukhiText));
    await handler(makeStaffEvent('POST', `/v1/files/${fileG.fileId}/complete`, coordSub));
    const gurmukhiNoticeRes = await handler(
      makeStaffEvent('POST', '/v1/notices', coordSub, { fileId: fileG.fileId }),
    );
    const gurmukhiNotice = JSON.parse(gurmukhiNoticeRes.body!).notice as {
      noticeId: string;
      suggestions: { script: string; requiresManualEntry: boolean };
    };
    expect(gurmukhiNotice.suggestions.script).toBe('GURMUKHI');
    expect(gurmukhiNotice.suggestions.requiresManualEntry).toBe(true);

    // 3. Separate approval order file -> Coordinator cannot verify it; Approver verifies it
    const createApprovalFile = await handler(
      makeStaffEvent('POST', '/v1/files', coordSub, {
        purpose: 'APPROVAL_ORDER',
        contentType: 'application/pdf',
      }),
    );
    const fileApproval = JSON.parse(createApprovalFile.body!).file as { fileId: string; s3Key: string };
    storage.putObject(fileApproval.s3Key, makeFakePdf(1, 'District Approval Order'));
    await handler(makeStaffEvent('POST', `/v1/files/${fileApproval.fileId}/complete`, coordSub));

    const createApproval = await handler(
      makeStaffEvent('POST', '/v1/approvals', coordSub, {
        fileId: fileApproval.fileId,
        issuer: 'Fictional District Administration',
        orderReference: 'DEMO/FSA/ORDER/2026-09',
        approvedDates: ['2026-01-19', '2026-01-20', '2026-01-21'],
        approvedBands: ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'],
      }),
    );
    expect(createApproval.statusCode).toBe(201);
    const approvalId = JSON.parse(createApproval.body!).approval.approvalId as string;

    // Coordinator trying to verify approval is blocked
    const coordVerify = await handler(
      makeStaffEvent('PATCH', `/v1/approvals/${approvalId}`, coordSub, { status: 'VERIFIED' }),
    );
    expect(coordVerify.statusCode).toBe(403);

    // Approver verifies approval
    const approverVerify = await handler(
      makeStaffEvent('PATCH', `/v1/approvals/${approvalId}`, approverSub, { status: 'VERIFIED' }),
    );
    expect(approverVerify.statusCode).toBe(200);

    // 4. Draft campaign 1, submit, and approve (reserves 2026-01-19..21)
    const draftPayload = {
      noticeId: notice1.noticeId,
      approvalId,
      policyJurisdiction: 'DEMO-DIST-SIM',
      policyVersion: 1,
      selectedDates: ['2026-01-19', '2026-01-20', '2026-01-21'],
      selectedBands: ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'],
      pickupSiteId: 'site-hall-01',
      pickupWindow: {
        startsAt: '2026-12-19T03:30:00Z',
        endsAt: '2026-12-19T07:30:00Z',
        timezone: 'Asia/Kolkata',
      },
    };

    const draft1Res = await handler(makeStaffEvent('POST', '/v1/campaigns', coordSub, draftPayload));
    expect(draft1Res.statusCode).toBe(201);
    const camp1 = JSON.parse(draft1Res.body!).campaign as { campaignId: string; version: number };

    const submit1 = await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp1.campaignId}/actions/submit`, coordSub, {
        expectedVersion: 1,
      }),
    );
    expect(submit1.statusCode).toBe(200);

    // Stale expectedVersion on approve -> 409
    const staleApprove = await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp1.campaignId}/actions/approve`, approverSub, {
        expectedVersion: 1,
      }),
    );
    expect(staleApprove.statusCode).toBe(409);

    const approve1 = await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp1.campaignId}/actions/approve`, approverSub, {
        expectedVersion: 2,
      }),
    );
    expect(approve1.statusCode).toBe(200);

    // 5. Draft campaign 2 with overlapping date 2026-01-20 -> approve blocked with 409 DATE_OVERLAP_CONFLICT
    const draft2Res = await handler(
      makeStaffEvent('POST', '/v1/campaigns', coordSub, {
        ...draftPayload,
        selectedDates: ['2026-01-20'],
      }),
    );
    const camp2 = JSON.parse(draft2Res.body!).campaign as { campaignId: string };
    await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp2.campaignId}/actions/submit`, coordSub, {
        expectedVersion: 1,
      }),
    );
    const overlapApprove = await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp2.campaignId}/actions/approve`, approverSub, {
        expectedVersion: 2,
      }),
    );
    expect(overlapApprove.statusCode).toBe(409);
    expect(JSON.parse(overlapApprove.body!).code).toBe('DATE_OVERLAP_CONFLICT');

    // 6. Cancelling campaign 1 (0 collected) releases dates so campaign 2 can approve
    const cancel1 = await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp1.campaignId}/actions/cancel`, approverSub, {
        expectedVersion: 3,
        reason: 'Superseded by single-day campaign',
      }),
    );
    expect(cancel1.statusCode).toBe(200);
    expect(JSON.parse(cancel1.body!).releaseReservedDates).toBe(true);

    const approve2AfterCancel = await handler(
      makeStaffEvent('POST', `/v1/campaigns/${camp2.campaignId}/actions/approve`, approverSub, {
        expectedVersion: 2,
      }),
    );
    expect(approve2AfterCancel.statusCode).toBe(200);
  });
});
