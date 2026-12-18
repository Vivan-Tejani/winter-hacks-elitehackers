import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import type { Campaign, StaffRole } from '@poshanpass/domain';
import type { DocumentStoragePort, TextractStarterPort, TokenSecretPort } from './adapters/ports.js';
import type { PoshanPassRepository } from './repos/types.js';
import { createStaffHttpHandler } from './routes/router.js';

export const SAMPLE_HISTORY_SCHOOL = 'school-demo-01';
export const SAMPLE_HISTORY_STAFF: Record<StaffRole, string> = {
  COORDINATOR: 'demo-sub-coordinator-01',
  APPROVER: 'demo-sub-approver-01',
  OPERATOR: 'demo-sub-operator-01',
};

const ALL_BANDS = ['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY'];

/** Earlier closures of the sample school. `missed` families never came to collect. */
const PAST = [
  {
    notice: 'CHD/EDU/2025-26/391',
    order: 'CHD/FCS/2025-26/087',
    dates: ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09'],
    uploadedAt: '2026-01-03T05:10:00Z',
    opensAt: '2026-01-05T04:30:00Z',
    closesAt: '2026-01-05T09:30:00Z',
    cause: 'COLD_WAVE',
    reason: 'cold wave',
    missed: 3,
  },
  {
    notice: 'CHD/EDU/2026-27/402',
    order: 'CHD/FCS/2026-27/104',
    dates: ['2026-12-10', '2026-12-11'],
    uploadedAt: '2026-12-09T06:20:00Z',
    opensAt: '2026-12-10T04:30:00Z',
    closesAt: '2026-12-10T08:30:00Z',
    cause: 'DENSE_FOG',
    reason: 'dense fog',
    missed: 1,
  },
];

function pdf(lines: string[]): Uint8Array {
  const text = lines
    .map((line, i) => `BT /F1 13 Tf 60 ${770 - i * 26} Td (${line}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, 'latin1');
}

/**
 * Gives the synthetic sample school some history. Every step goes through the real staff API with a
 * clock set in the past, so totals, receipts and audit entries are produced, not typed in.
 */
export async function seedPastCampaigns(deps: {
  repo: PoshanPassRepository;
  storage: DocumentStoragePort;
  textractStarter: TextractStarterPort;
  tokenSecret: TokenSecretPort;
  putDocument(key: string, bytes: Uint8Array): void | Promise<void>;
  staffSubs: Record<StaffRole, string>;
  schoolId: string;
}): Promise<void> {
  const { COORDINATOR, APPROVER, OPERATOR } = deps.staffSubs;
  let clock = 0;
  const handler = createStaffHttpHandler({
    ...deps,
    localAuthMode: true,
    now: () => new Date(clock).toISOString(),
  });

  const call = async <T>(
    sub: string,
    method: string,
    path: string,
    body?: unknown,
    extra: { query?: Record<string, string>; headers?: Record<string, string> } = {},
  ): Promise<T> => {
    const event = {
      version: '2.0',
      routeKey: '$default',
      rawPath: path,
      rawQueryString: '',
      headers: { authorization: `Bearer dev:${sub}`, ...extra.headers },
      queryStringParameters: extra.query ?? {},
      requestContext: { requestId: 'seed', http: { method, path } },
      body: body === undefined ? '' : JSON.stringify(body),
      isBase64Encoded: false,
    } as unknown as APIGatewayProxyEventV2;
    const res = await handler(event);
    if (!res.statusCode || res.statusCode >= 300) {
      throw new Error(`Seeding failed at ${method} ${path}: ${res.body}`);
    }
    return JSON.parse(res.body ?? '{}') as T;
  };

  const upload = async (purpose: string, lines: string[]) => {
    const { file } = await call<{ file: { fileId: string; s3Key: string } }>(
      COORDINATOR,
      'POST',
      '/v1/files',
      { purpose, contentType: 'application/pdf' },
    );
    await deps.putDocument(file.s3Key, pdf(lines));
    await call(COORDINATOR, 'POST', `/v1/files/${file.fileId}/complete`);
    return file.fileId;
  };

  for (const past of PAST) {
    const minutes = (n: number) => {
      clock += n * 60_000;
    };
    clock = Date.parse(past.uploadedAt);

    const createHistory = async () => {
      const { notice } = await call<{ notice: { noticeId: string } }>(
        COORDINATOR,
        'POST',
        '/v1/notices',
        {
          fileId: await upload('CLOSURE_NOTICE', [
            'OFFICE OF THE DISTRICT EDUCATION OFFICER, CHANDANPUR',
            `Order No: ${past.notice}`,
            `Schools closed for Bal Vatika and Classes I to VIII due to ${past.reason} on:`,
            past.dates.join(', '),
            'Sample document made for PoshanPass. Not an official order.',
          ]),
        },
      );
      minutes(4);
      await call(COORDINATOR, 'PATCH', `/v1/notices/${notice.noticeId}`, {
        issuer: 'Office of the District Education Officer, Chandanpur',
        orderReference: past.notice,
        confirmedDates: past.dates,
        coveredBands: ALL_BANDS,
        closureCause: past.cause,
      });

      minutes(35);
      const { approval } = await call<{ approval: { approvalId: string } }>(
        COORDINATOR,
        'POST',
        '/v1/approvals',
        {
          fileId: await upload('APPROVAL_ORDER', [
            'OFFICE OF THE DISTRICT COLLECTOR, CHANDANPUR',
            `Order No: ${past.order}`,
            'Foodgrain distribution approved for Bal Vatika and Classes I to VIII on:',
            past.dates.join(', '),
            'Sample document made for PoshanPass. Not an official order.',
          ]),
          issuer: 'Office of the District Collector, Chandanpur',
          orderReference: past.order,
          approvedDates: past.dates,
          approvedBands: ALL_BANDS,
        },
      );
      minutes(6);
      const { campaign } = await call<{ campaign: Campaign }>(
        COORDINATOR,
        'POST',
        '/v1/campaigns',
        {
          noticeId: notice.noticeId,
          approvalId: approval.approvalId,
          policyJurisdiction: 'DEMO-DIST-SIM',
          policyVersion: 1,
          selectedDates: past.dates,
          selectedBands: ALL_BANDS,
          pickupSiteId: 'site-hall-01',
          pickupWindow: {
            startsAt: past.opensAt,
            endsAt: past.closesAt,
            timezone: 'Asia/Kolkata',
          },
        },
      );
      return campaign;
    };
    let campaign: Campaign | undefined;
    let cursor: string | null = null;
    do {
      const page = await deps.repo.listCampaignsBySchool(deps.schoolId, { cursor });
      for (const candidate of page.items) {
        if (!candidate.snapshot) continue;
        const notice = await deps.repo.getNotice(deps.schoolId, candidate.snapshot.noticeId);
        if (notice?.orderReference === past.notice) {
          campaign = await deps.repo.getCampaign(candidate.campaignId) ?? undefined;
          break;
        }
      }
      cursor = page.nextCursor;
    } while (!campaign && cursor);
    if (campaign?.state === 'CLOSED') continue;
    let activeCampaign = campaign ?? await createHistory();
    const path = `/v1/campaigns/${activeCampaign.campaignId}`;
    const act = async (sub: string, action: string) => {
      const result = await call<{ campaign: Campaign }>(sub, 'POST', `${path}/actions/${action}`,
        { expectedVersion: activeCampaign.version });
      activeCampaign = result.campaign;
    };

    if (activeCampaign.state === 'DRAFT') {
      minutes(3);
      await act(COORDINATOR, 'submit');
    }
    if (activeCampaign.state === 'IN_REVIEW') {
      minutes(92);
      await call(APPROVER, 'PATCH', `/v1/approvals/${activeCampaign.snapshot!.approvalId}`, { status: 'VERIFIED' });
      minutes(2);
      await act(APPROVER, 'approve');
    }
    if (activeCampaign.state === 'APPROVED') {
      minutes(18);
      await act(COORDINATOR, 'publish');
    }
    if (activeCampaign.state !== 'PUBLISHED') throw new Error('Unexpected synthetic history campaign state.');

    const { items } = await call<{ items: { groupedCode: string; state: string; studentRef: string }[] }>(
      COORDINATOR,
      'GET',
      `${path}/passes`,
      undefined,
      { query: { limit: '80' } },
    );
    clock = Date.parse(past.opensAt);
    const byCode = await deps.repo.listCampaignPasses(activeCampaign.campaignId);
    const order = new Map(byCode.map((pass) => [pass.studentRef, pass.studentId]));
    items.sort((a, b) => order.get(a.studentRef)!.localeCompare(order.get(b.studentRef)!));
    for (const [i, pass] of items.slice(past.missed).entries()) {
      if (pass.state === 'COLLECTED') continue;
      minutes(1 + (i % 4));
      await call(OPERATOR, 'POST', `${path}/pickup/redeem`, { code: pass.groupedCode }, {
        headers: { 'idempotency-key': `seed-${activeCampaign.campaignId}-${i}` },
      });
    }

    clock = Date.parse(past.closesAt);
    minutes(45);
    await act(APPROVER, 'close');
  }
}
