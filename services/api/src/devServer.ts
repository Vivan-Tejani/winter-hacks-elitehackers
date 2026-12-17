import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { MemoryPoshanPassRepository } from './repos/memoryRepo.js';
import { createFamilyHttpHandler, createStaffHttpHandler } from './routes/router.js';
import { seedFixturesIntoRepository } from './seed.js';

const ALLOWED_LOCAL_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function toApiGatewayEvent(req: IncomingMessage, body: string): APIGatewayProxyEventV2 {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1:8787');
  const headers: Record<string, string> = {};
  for (const [key, val] of Object.entries(req.headers)) {
    if (typeof val === 'string') {
      headers[key.toLowerCase()] = val;
    } else if (Array.isArray(val)) {
      headers[key.toLowerCase()] = val.join(',');
    }
  }
  const queryStringParameters: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    queryStringParameters[key] = value;
  });

  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: url.pathname,
    rawQueryString: url.search.replace(/^\?/, ''),
    headers,
    queryStringParameters,
    requestContext: {
      accountId: 'local',
      apiId: 'local',
      domainName: url.hostname,
      domainPrefix: 'local',
      http: {
        method: (req.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: headers['user-agent'] ?? 'local',
      },
      requestId: randomUUID(),
      routeKey: '$default',
      stage: '$default',
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body,
    isBase64Encoded: false,
  };
}

export async function createLocalDevServer() {
  const repo = new MemoryPoshanPassRepository();
  await seedFixturesIntoRepository(repo);

  const staffHandler = createStaffHttpHandler({ repo, localAuthMode: true });
  const familyHandler = createFamilyHttpHandler();

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_LOCAL_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, idempotency-key');
    }

    if ((req.method ?? 'GET').toUpperCase() === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const body = await readBody(req);
    const event = toApiGatewayEvent(req, body);
    const result = event.rawPath.startsWith('/v1/family/')
      ? await familyHandler(event)
      : await staffHandler(event);

    res.statusCode = result.statusCode ?? 200;
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        if (v !== undefined) {
          res.setHeader(k, String(v));
        }
      }
    }
    res.end(result.body ?? '');
  });

  return { server, repo };
}

// Run directly via `node --import tsx` or compiled JS if executed as CLI
const isMain = process.argv[1]?.endsWith('devServer.ts') || process.argv[1]?.endsWith('devServer.js');
if (isMain) {
  const port = Number(process.env['PORT'] ?? 8787);
  const { server } = await createLocalDevServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`PoshanPass local API listening on http://127.0.0.1:${port}`);
  });
}
