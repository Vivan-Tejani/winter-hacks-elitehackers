import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError, type FrozenAllocation } from '@poshanpass/domain';

const CODE_DOMAIN = 'poshanpass:v1:code';
const LOOKUP_DOMAIN = 'poshanpass:v1:lookup';
const LINK_DOMAIN = 'poshanpass:v1:family-link';
const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60;

export function derivePickupCode(params: {
  secret: string;
  campaignId: string;
  studentId: string;
  counter: number;
}): string {
  const mac = createHmac('sha256', params.secret)
    .update(`${CODE_DOMAIN}|${params.campaignId}|${params.studentId}|${params.counter}`)
    .digest();
  // Read 48-bit unsigned integer mod 10^10 for uniform 10-digit code
  const num = mac.readUIntBE(0, 6) % 10_000_000_000;
  return String(num).padStart(10, '0');
}

export function computeCodeDigest(params: {
  secret: string;
  campaignId: string;
  code: string;
}): string {
  return createHmac('sha256', params.secret)
    .update(`${LOOKUP_DOMAIN}|${params.campaignId}|${params.code}`)
    .digest('hex');
}

export interface GeneratedPassEntry {
  allocation: FrozenAllocation;
  code: string;
  codeDigest: string;
  derivationCounter: number;
}

/**
 * Deterministically generates collision-free 10-digit codes and keyed lookup digests
 * sorted by synthetic studentId.
 */
export function generateCampaignPassEntries(params: {
  secret: string;
  campaignId: string;
  allocations: readonly FrozenAllocation[];
}): GeneratedPassEntry[] {
  const sorted = [...params.allocations].sort((a, b) =>
    a.studentId.localeCompare(b.studentId),
  );
  const usedDigests = new Set<string>();
  const usedCodes = new Set<string>();
  const result: GeneratedPassEntry[] = [];

  for (const allocation of sorted) {
    let counter = 0;
    let code = '';
    let codeDigest = '';

    while (counter < 10_000) {
      code = derivePickupCode({
        secret: params.secret,
        campaignId: params.campaignId,
        studentId: allocation.studentId,
        counter,
      });
      codeDigest = computeCodeDigest({
        secret: params.secret,
        campaignId: params.campaignId,
        code,
      });
      if (!usedDigests.has(codeDigest) && !usedCodes.has(code)) {
        break;
      }
      counter += 1;
    }

    if (usedDigests.has(codeDigest) || usedCodes.has(code)) {
      throw new Error('Unable to resolve intra-campaign pickup code collision');
    }

    usedDigests.add(codeDigest);
    usedCodes.add(code);
    result.push({ allocation, code, codeDigest, derivationCounter: counter });
  }

  return result;
}

export interface FamilyTokenClaims {
  v: 1;
  cid: string;
  pid: string;
  exp: number;
}

export function signFamilyToken(params: {
  secret: string;
  campaignId: string;
  codeDigest: string;
  pickupWindowEndsAtIso: string;
}): { token: string; expiresAtEpochSeconds: number } {
  const endsMs = Date.parse(params.pickupWindowEndsAtIso);
  if (Number.isNaN(endsMs)) {
    throw new DomainError('VALIDATION_ERROR', 'Invalid pickupWindow.endsAt timestamp.');
  }
  const exp = Math.floor(endsMs / 1000) + SEVEN_DAYS_SECONDS;
  const payload: FamilyTokenClaims = {
    v: 1,
    cid: params.campaignId,
    pid: params.codeDigest,
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', params.secret)
    .update(`${LINK_DOMAIN}|${encoded}`)
    .digest('base64url');
  return {
    token: `${encoded}.${sig}`,
    expiresAtEpochSeconds: exp,
  };
}

export function verifyFamilyToken(params: {
  secret: string;
  token: string;
  nowEpochSeconds?: number;
}): FamilyTokenClaims {
  const dotIdx = params.token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === params.token.length - 1 || params.token.indexOf('.', dotIdx + 1) !== -1) {
    throw new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.');
  }

  const encoded = params.token.slice(0, dotIdx);
  const providedSig = params.token.slice(dotIdx + 1);

  const expectedSig = createHmac('sha256', params.secret)
    .update(`${LINK_DOMAIN}|${encoded}`)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    throw new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.');
  }

  let parsed: Partial<FamilyTokenClaims>;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<FamilyTokenClaims>;
  } catch {
    throw new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.');
  }

  if (
    parsed.v !== 1 ||
    typeof parsed.cid !== 'string' ||
    parsed.cid.length === 0 ||
    typeof parsed.pid !== 'string' ||
    parsed.pid.length === 0 ||
    typeof parsed.exp !== 'number' ||
    !Number.isInteger(parsed.exp)
  ) {
    throw new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.');
  }

  const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (now > parsed.exp) {
    throw new DomainError('PASS_UNAVAILABLE', 'This pass link has expired.');
  }

  return parsed as FamilyTokenClaims;
}
