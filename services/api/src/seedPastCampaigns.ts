import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import type {
  MemoryDocumentStorage,
  MemoryTextractStarter,
  MemoryTokenSecret,
} from './adapters/memoryAdapters.js';
import type { PoshanPassRepository } from './repos/types.js';
import { createStaffHttpHandler } from './routes/router.js';

const COORDINATOR = 'demo-sub-coordinator-01';
const APPROVER = 'demo-sub-approver-01';
const OPERATOR = 'demo-sub-operator-01';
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
 * Gives the local sample school some history. Every step goes through the real staff API with a
 * clock set in the past, so totals, receipts and audit entries are produced, not typed in.
 */
export async function seedPastCampaigns(deps: {
  repo: PoshanPassRepository;
  storage: MemoryDocumentStorage;
  textractStarter: MemoryTextractStarter;
  tokenSecret: MemoryTokenSecret;
}): Promise<void> {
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
    deps.storage.putObject(file.s3Key, pdf(lines));
    await call(COORDINATOR, 'POST', `/v1/files/${file.fileId}/complete`);
    return file.fileId;
  };

  for (const past of PAST) {
    const minutes = (n: number) => {
      clock += n * 60_000;
    };
    clock = Date.parse(past.uploadedAt);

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
    const { campaign } = await call<{ campaign: { campaignId: string } }>(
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
    const path = `/v1/campaigns/${campaign.campaignId}`;
    const act = (sub: string, action: string, expectedVersion: number) =>
      call(sub, 'POST', `${path}/actions/${action}`, { expectedVersion });

    minutes(3);
    await act(COORDINATOR, 'submit', 1);
    minutes(92);
    await call(APPROVER, 'PATCH', `/v1/approvals/${approval.approvalId}`, { status: 'VERIFIED' });
    minutes(2);
    await act(APPROVER, 'approve', 2);
    minutes(18);
    await act(COORDINATOR, 'publish', 3);

    const { items } = await call<{ items: { groupedCode: string }[] }>(
      COORDINATOR,
      'GET',
      `${path}/passes`,
      undefined,
      { query: { limit: '80' } },
    );
    clock = Date.parse(past.opensAt);
    for (const [i, pass] of items.slice(past.missed).entries()) {
      minutes(1 + (i % 4));
      await call(OPERATOR, 'POST', `${path}/pickup/redeem`, { code: pass.groupedCode }, {
        headers: { 'idempotency-key': `seed-${campaign.campaignId}-${i}` },
      });
    }

    clock = Date.parse(past.closesAt);
    minutes(45);
    await act(APPROVER, 'close', 4);
  }
}
