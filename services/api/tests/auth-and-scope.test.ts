import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, describe, expect, it } from 'vitest';
import type { Campaign } from '@poshanpass/domain';
import {
  createFamilyHttpHandler,
  createLocalDevServer,
  createStaffHttpHandler,
  Keys,
  MemoryPoshanPassRepository,
  MemoryTokenSecret,
  REQUIRED_STAFF_SCOPE,
  seedFixturesIntoRepository,
} from '../src/index.js';

function makeEvent(
  method: string,
  path: string,
  options: {
    jwtSub?: string;
    jwtScopes?: string[];
    authHeader?: string;
    query?: Record<string, string>;
  } = {},
): APIGatewayProxyEventV2 {
  const headers: Record<string, string> = {};
  if (options.authHeader) {
    headers['authorization'] = options.authHeader;
  }
  const requestContext: APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: { jwt: { claims: Record<string, unknown>; scopes: string[] } };
  } = {
    accountId: '123456789012',
    apiId: 'api-id',
    domainName: 'api.example.com',
    domainPrefix: 'api',
    http: {
      method,
      path,
      protocol: 'HTTP/1.1',
      sourceIp: '127.0.0.1',
      userAgent: 'vitest',
    },
    requestId: 'req-test-1',
    routeKey: '$default',
    stage: '$default',
    time: '2026-12-18T00:00:00Z',
    timeEpoch: 1,
  };

  if (options.jwtSub) {
    requestContext.authorizer = {
      jwt: {
        claims: { sub: options.jwtSub },
        scopes: options.jwtScopes ?? [REQUIRED_STAFF_SCOPE],
      },
    };
  }

  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers,
    ...(options.query ? { queryStringParameters: options.query } : {}),
    requestContext,
    isBase64Encoded: false,
  };
}

describe('Phase 3 auth, scope enforcement, and keys', () => {
  const originalLambdaName = process.env['AWS_LAMBDA_FUNCTION_NAME'];

  afterEach(() => {
    if (originalLambdaName === undefined) {
      delete process.env['AWS_LAMBDA_FUNCTION_NAME'];
    } else {
      process.env['AWS_LAMBDA_FUNCTION_NAME'] = originalLambdaName;
    }
  });

  it('builds canonical DynamoDB single-table keys', () => {
    expect(Keys.staffProfile('sub-1')).toEqual({ PK: 'STAFF#sub-1', SK: 'PROFILE' });
    expect(Keys.schoolDateReservation('school-1', '2026-01-19')).toEqual({
      PK: 'SCHOOL#school-1',
      SK: 'DAY#2026-01-19',
    });
    expect(Keys.pass('camp-1', 'digest-abc')).toEqual({
      PK: 'CAMPAIGN#camp-1',
      SK: 'PASS#digest-abc',
    });
  });

  it('allows /v1/health publicly and blocks unauthenticated staff requests', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    const handler = createStaffHttpHandler({ repo, localAuthMode: false });

    const health = await handler(makeEvent('GET', '/v1/health'));
    expect(health.statusCode).toBe(200);

    const meUnauth = await handler(makeEvent('GET', '/v1/me'));
    expect(meUnauth.statusCode).toBe(401);
  });

  it('rejects missing scope, unknown user, inactive staff, and dev tokens inside Lambda', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    const handler = createStaffHttpHandler({ repo, localAuthMode: true });

    const missingScope = await handler(
      makeEvent('GET', '/v1/me', {
        jwtSub: 'demo-sub-coordinator-01',
        jwtScopes: ['openid'],
      }),
    );
    expect(missingScope.statusCode).toBe(403);

    const unknownUser = await handler(
      makeEvent('GET', '/v1/me', { jwtSub: 'unknown-sub' }),
    );
    expect(unknownUser.statusCode).toBe(403);

    await repo.upsertStaffAssignment({
      cognitoSub: 'inactive-sub',
      role: 'COORDINATOR',
      districtId: 'dist-demo-sim-01',
      schoolId: 'school-demo-01',
      displayRoleLabel: 'Inactive',
      active: false,
    });
    const inactiveRes = await handler(makeEvent('GET', '/v1/me', { jwtSub: 'inactive-sub' }));
    expect(inactiveRes.statusCode).toBe(403);

    // Defense-in-depth: dev token rejected if AWS_LAMBDA_FUNCTION_NAME is present
    process.env['AWS_LAMBDA_FUNCTION_NAME'] = 'poshanpass-demo-staff-api';
    const devInLambda = await handler(
      makeEvent('GET', '/v1/me', { authHeader: 'Bearer dev:demo-sub-coordinator-01' }),
    );
    expect(devInLambda.statusCode).toBe(401);
  });

  it('enforces school and role scopes even when UI is bypassed', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);

    const baseCampaign: Omit<Campaign, 'campaignId' | 'state' | 'pickupSite'> = {
      schoolId: 'school-demo-01',
      districtId: 'dist-demo-sim-01',
      version: 1,
      pickupWindow: {
        startsAt: '2026-12-19T03:30:00Z',
        endsAt: '2026-12-19T07:30:00Z',
        timezone: 'Asia/Kolkata',
      },
      issuedCount: 0,
      collectedCount: 0,
      collectedGrainGrams: 0,
    };

    await repo.saveCampaign(
      {
        ...baseCampaign,
        campaignId: 'camp-draft',
        state: 'DRAFT',
        pickupSite: { siteId: 'site-hall-01', label: 'Hall', instructions: 'Gate' },
      },
      '2026-12-18T01:00:00Z',
    );
    await repo.saveCampaign(
      {
        ...baseCampaign,
        campaignId: 'camp-pub-hall',
        state: 'PUBLISHED',
        pickupSite: { siteId: 'site-hall-01', label: 'Hall', instructions: 'Gate' },
      },
      '2026-12-18T02:00:00Z',
    );
    await repo.saveCampaign(
      {
        ...baseCampaign,
        campaignId: 'camp-pub-other-site',
        state: 'PUBLISHED',
        pickupSite: { siteId: 'site-other', label: 'Other', instructions: 'Gate' },
      },
      '2026-12-18T03:00:00Z',
    );

    const handler = createStaffHttpHandler({ repo, localAuthMode: false });

    // Coordinator reads /v1/me, /campaigns, and /roster for assigned school
    const coordMe = await handler(makeEvent('GET', '/v1/me', { jwtSub: 'demo-sub-coordinator-01' }));
    expect(coordMe.statusCode).toBe(200);
    const coordCampaigns = await handler(
      makeEvent('GET', '/v1/schools/school-demo-01/campaigns', {
        jwtSub: 'demo-sub-coordinator-01',
      }),
    );
    expect(coordCampaigns.statusCode).toBe(200);
    expect(JSON.parse(coordCampaigns.body!).items).toHaveLength(3);

    // Cross-school access rejected
    const wrongSchool = await handler(
      makeEvent('GET', '/v1/schools/school-other-99/campaigns', {
        jwtSub: 'demo-sub-coordinator-01',
      }),
    );
    expect(wrongSchool.statusCode).toBe(403);

    // Operator cannot access roster endpoint (403 INSUFFICIENT_AUTHORITY)
    const opRoster = await handler(
      makeEvent('GET', '/v1/schools/school-demo-01/roster', {
        jwtSub: 'demo-sub-operator-01',
      }),
    );
    expect(opRoster.statusCode).toBe(403);
    expect(JSON.parse(opRoster.body!).code).toBe('INSUFFICIENT_AUTHORITY');

    // Operator campaign list only returns PUBLISHED campaigns at their assigned pickup site
    const opCampaigns = await handler(
      makeEvent('GET', '/v1/schools/school-demo-01/campaigns', {
        jwtSub: 'demo-sub-operator-01',
      }),
    );
    expect(opCampaigns.statusCode).toBe(200);
    const opItems = JSON.parse(opCampaigns.body!).items as Campaign[];
    expect(opItems.map((c) => c.campaignId)).toEqual(['camp-pub-hall']);
  });

  it('sets no-store header on family API responses', async () => {
    const repo = new MemoryPoshanPassRepository();
    const familyHandler = createFamilyHttpHandler({
      repo,
      tokenSecret: new MemoryTokenSecret(),
    });
    const ev = makeEvent('POST', '/v1/family/pass');
    ev.body = JSON.stringify({ token: 'invalid-token' });
    const res = await familyHandler(ev);
    expect(res.statusCode).toBe(404);
    expect(res.headers?.['cache-control']).toBe('no-store');
  });

  it('handles malformed path encoding cleanly and serves local HTTP requests', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo);
    const handler = createStaffHttpHandler({ repo, localAuthMode: false });

    const malformed = await handler(
      makeEvent('GET', '/v1/schools/%E0%A4%A/campaigns', {
        jwtSub: 'demo-sub-coordinator-01',
      }),
    );
    expect(malformed.statusCode).toBe(400);

    const { server } = await createLocalDevServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected TCP port');
      }
      const base = `http://127.0.0.1:${address.port}`;

      const meRes = await fetch(`${base}/v1/me`, {
        headers: {
          origin: 'http://localhost:5173',
          authorization: 'Bearer dev:demo-sub-approver-01',
        },
      });
      expect(meRes.status).toBe(200);
      expect(meRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
      const meBody = (await meRes.json()) as { staff: { role: string } };
      expect(meBody.staff.role).toBe('APPROVER');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
