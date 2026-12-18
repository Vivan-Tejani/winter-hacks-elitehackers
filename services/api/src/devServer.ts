import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { runSms, sealContact, type SmsConfig } from './sms/receipts.js';
import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  MemoryAudioSynthesisAdapter,
  MemoryDocumentStorage,
  MemoryTextractStarter,
  MemoryTokenSecret,
} from './adapters/memoryAdapters.js';
import { MemoryPoshanPassRepository } from './repos/memoryRepo.js';
import { createFamilyHttpHandler, createStaffHttpHandler } from './routes/router.js';
import { SAMPLE_SCHOOL_DIR, seedFixturesIntoRepository } from './seed.js';
import { runReminders } from './reports/reminders.js';
import { SAMPLE_HISTORY_SCHOOL, SAMPLE_HISTORY_STAFF, seedPastCampaigns } from './seedPastCampaigns.js';

const ALLOWED_LOCAL_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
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
  await seedFixturesIntoRepository(repo, SAMPLE_SCHOOL_DIR);
  const storage = new MemoryDocumentStorage();
  const textractStarter = new MemoryTextractStarter(repo, storage);
  const tokenSecret = new MemoryTokenSecret();
  const audio = new MemoryAudioSynthesisAdapter();
  await seedPastCampaigns({
    repo, storage, textractStarter, tokenSecret, schoolId: SAMPLE_HISTORY_SCHOOL,
    putDocument: (key, bytes) => { storage.putObject(key, bytes); },
    staffSubs: SAMPLE_HISTORY_STAFF,
  });

  // Seed contacts only after historical redemptions. No AWS sender is loaded locally.
  const key = randomUUID();
  const sms: SmsConfig = { mode: 'simulate', key: { async getSigningSecret() { return key; } } };
  for (const student of await repo.listRoster(SAMPLE_HISTORY_SCHOOL)) {
    await repo.sms.setContact(SAMPLE_HISTORY_SCHOOL, student.studentId, await sealContact(
      sms, SAMPLE_HISTORY_SCHOOL, student.studentId, 'hi', 'demo', new Date(0).toISOString(), 'fixture',
    ));
  }
  const staffHandler = createStaffHttpHandler({
    sms,
    repo,
    storage,
    textractStarter,
    tokenSecret,
    localAuthMode: true,
  });
  const familyHandler = createFamilyHttpHandler({ repo, tokenSecret, audio });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_LOCAL_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, idempotency-key');
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1:8787');
    const rawBytes = await readRawBody(req);

    // Local presigned upload target simulation (never exists in deployed Lambda)
    if ((method === 'PUT' || method === 'POST') && url.pathname.startsWith('/v1/local-upload/')) {
      const key = decodeURIComponent(url.pathname.slice('/v1/local-upload/'.length));
      const versionId = storage.putObject(key, new Uint8Array(rawBytes));
      res.statusCode = 204;
      res.setHeader('x-local-version-id', versionId);
      res.end();
      return;
    }

    // Local presigned preview simulation (deployed environments use signed S3 URLs)
    if (method === 'GET' && url.pathname === '/v1/local-preview') {
      const key = url.searchParams.get('key') ?? '';
      const bytes = storage.getObject(key, url.searchParams.get('versionId') ?? '');
      if (!bytes) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader(
        'Content-Type',
        key.endsWith('.pdf') ? 'application/pdf' : key.endsWith('.png') ? 'image/png' : 'image/jpeg',
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.end(Buffer.from(bytes));
      return;
    }

    if (method === 'GET' && url.pathname.startsWith('/v1/local-audio/')) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.end(Buffer.from([0xff, 0xfb, 0x90, 0x00]));
      return;
    }

    const event = toApiGatewayEvent(req, rawBytes.toString('utf8'));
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

  // The local demo catches up once at startup and then runs at 08:00 IST.
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    const day = 86_400_000;
    const untilNext = day - ((Date.now() + day - 150 * 60_000) % day);
    timer = setTimeout(tick, untilNext);
    timer.unref();
    void runReminders(repo, ['school-demo-01'], Date.now()).catch(() =>
      console.warn('Local reminder run failed.'));
  };
  server.once('listening', () => {
    tick();
    const dispatch = setInterval(() => {
      void runSms(repo.sms, sms, Date.now()).catch(() => console.warn('Local SMS simulation failed.'));
    }, 500);
    dispatch.unref();
    server.once('close', () => clearInterval(dispatch));
  });
  server.once('close', () => clearTimeout(timer));
  return { server, repo, storage };
}

const isMain = process.argv[1]?.endsWith('devServer.ts') || process.argv[1]?.endsWith('devServer.js');
if (isMain) {
  const port = Number(process.env['PORT'] ?? 8787);
  const { server } = await createLocalDevServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`PoshanPass local API listening on http://127.0.0.1:${port}`);
  });
}
