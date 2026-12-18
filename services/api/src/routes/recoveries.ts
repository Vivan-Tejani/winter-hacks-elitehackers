import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  assertStaffAuthorized,
  DomainError,
  findMissedPickups,
  recoveryStatus,
  RecoverySchema,
  type StaffAssignment,
  type Recovery,
  type RecoveryAction,
  type RecoveryView,
} from '@poshanpass/domain';
import type { PoshanPassRepository } from '../repos/types.js';
import {
  derivePickupCode,
  computeCodeDigest,
  signFamilyToken,
  type FamilyTokenClaims,
} from '../crypto/tokens.js';
import { newJob, type SmsConfig } from '../sms/receipts.js';
import type { StockMovement } from '../repos/stock.js';
import type { TokenSecretPort } from '../adapters/ports.js';

function denied(): never {
  throw new DomainError('FORBIDDEN', 'This recovery is outside your assignment.');
}
function stale(): never {
  throw new DomainError('STALE_VERSION', 'Recovery changed. Refresh and check the current status.');
}
function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

function project(row: Recovery, staff: StaffAssignment, now: number): RecoveryView {
  const {
    id,
    version,
    grainGrams,
    dates,
    pickupSite,
    pickupWindow,
    reference,
    fileId,
    reason,
    requestedAt,
    decidedAt,
    receipt,
  } = row;
  return {
    id,
    version,
    grainGrams,
    dates,
    pickupSite,
    pickupWindow,
    requestedAt,
    decidedAt,
    status: recoveryStatus(row, now),
    ...(row.stockReserved ? { stockReserved: true } : {}),
    ...(staff.role === 'OPERATOR' ? {} : { reference, fileId, ...(reason ? { reason } : {}) }),
    ...(staff.role === 'COORDINATOR'
      ? { studentRef: row.studentRef, studentId: row.studentId, campaignId: row.campaignId }
      : {}),
    ...(receipt
      ? { receipt: { receiptId: receipt.receiptId, collectedAt: receipt.collectedAt } }
      : {}),
  };
}

async function eligible(
  repo: PoshanPassRepository,
  staff: StaffAssignment,
  campaignId: string,
  studentId: string,
  now: number,
) {
  const campaign = await repo.getCampaign(campaignId);
  if (
    !campaign ||
    campaign.campaignId !== campaignId ||
    campaign.schoolId !== staff.schoolId ||
    campaign.districtId !== staff.districtId
  )
    return denied();
  const missed = findMissedPickups(campaign, await repo.listCampaignPasses(campaignId), now);
  const allocation = campaign.snapshot?.allocations.find((a) => a.studentId === studentId);
  if (!allocation || !missed?.students.some((s) => s.studentId === studentId))
    return invalid('Only an uncollected pass from a closed campaign qualifies.');
  const review = await repo.getReview(staff.schoolId, studentId);
  if (!review?.reviewedIds.includes(campaignId))
    return invalid('Complete the review for this missed pickup first.');
  return { allocation, dates: missed.approvedWorkingDates, site: campaign.pickupSite };
}

export async function recoveries(
  repo: PoshanPassRepository,
  staff: StaffAssignment,
  now: number,
  secretPort?: TokenSecretPort,
  input?: RecoveryAction,
  key?: string,
  sms?: SmsConfig,
) {
  const school = await repo.getSchool(staff.schoolId);
  if (
    !staff.active ||
    !school ||
    school.districtId !== staff.districtId ||
    school.schoolId !== staff.schoolId
  )
    return denied();
  const { schoolId, districtId } = school;
  if (!input) {
    const rows = (await repo.listRecoveries(schoolId)).filter(
      (row) =>
        row.districtId === districtId &&
        row.schoolId === schoolId &&
        (staff.role !== 'OPERATOR' ||
          (staff.pickupSiteId === row.pickupSite.siteId &&
            ['APPROVED', 'COLLECTED'].includes(row.status))),
    );
    return {
      items: rows
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
        .map((row) => project(row, staff, now)),
    };
  }
  const at = new Date(now).toISOString();
  const actor = staff.cognitoSub;
  const version = input.expectedVersion + 1;
  const commit = async (row: Recovery, stock?: StockMovement) => {
    if (!(await repo.saveRecovery(RecoverySchema.parse(row), stock))) return stale();
    return { item: project(row, staff, now) };
  };
  if (input.action === 'REQUEST') {
    assertStaffAuthorized(staff, 'recovery:request', school);
    const { campaignId, studentId, fileId, reference, pickupWindow } = input;
    const id = createHash('sha256')
      .update(JSON.stringify([schoolId, campaignId, studentId]))
      .digest('hex');
    const old = await repo.getRecovery(schoolId, id);
    if (
      (old?.version ?? 0) !== input.expectedVersion ||
      (old && !['DECLINED', 'EXPIRED'].includes(recoveryStatus(old, now)))
    )
      return stale();
    const { allocation, dates, site } = await eligible(repo, staff, campaignId, studentId, now);
    const pickupSite = school.pickupSites.find((s) => s.siteId === site.siteId);
    if (!pickupSite) return invalid('Original site is no longer active.');
    if (Date.parse(pickupWindow.endsAt) <= now)
      return invalid('Choose a pickup window that has not ended.');
    const file = await repo.getFile(schoolId, fileId);
    if (
      file?.purpose !== 'RECOVERY_ORDER' ||
      file.schoolId !== schoolId ||
      file.status !== 'READY' ||
      !file.s3VersionId ||
      file.uploadedBySub !== actor
    )
      return invalid('Attach a separate recovery order.');
    return commit({
      id,
      schoolId,
      districtId,
      campaignId,
      studentId,
      studentRef: allocation.studentRef,
      band: allocation.band,
      grainGrams: allocation.grainGrams,
      dates,
      pickupSite,
      pickupWindow,
      fileId,
      fileVersion: file.s3VersionId,
      reference,
      requestedBy: actor,
      requestedAt: at,
      version,
      status: 'REQUESTED',
    }, old?.stockReserved ? { schoolId, siteId: old.pickupSite.siteId, kind: 'release', grams: old.grainGrams } : undefined);
  }
  const row = await repo.getRecovery(schoolId, input.id);
  if (!row || row.id !== input.id || row.schoolId !== schoolId || row.districtId !== districtId)
    return denied();
  const { action } = input;
  // Neither a fresh approval nor a retry may change the source allocation.
  // This branch verifies the operator and code before returning even a replayed receipt.
  if (action === 'CHECK' || action === 'REDEEM') {
    assertStaffAuthorized(staff, action === 'CHECK' ? 'pickup:lookup' : 'pickup:redeem', {
      schoolId,
      districtId,
      pickupSiteId: row.pickupSite.siteId,
    });
    if (actor === row.requestedBy || actor === row.decidedBy) return denied();
    await repo.incrementOperatorRateLimit(actor, at.slice(0, 16), 30);
    if (!secretPort || !row.codeDigest || !row.passId) return denied();
    const digest = computeCodeDigest({
      secret: await secretPort.getSigningSecret(),
      campaignId: row.passId,
      code: input.code,
    });
    if (!timingSafeEqual(Buffer.from(digest), Buffer.from(row.codeDigest)))
      throw new DomainError('NOT_FOUND', 'Code does not match this recovery.');
    if (action === 'REDEEM' && (!key || !/^[-_a-zA-Z0-9]{8,128}$/.test(key)))
      return invalid('A valid Idempotency-Key is required.');
    const replay = (saved: Recovery | undefined) =>
      saved?.status === 'COLLECTED' &&
      saved.requestKey === key &&
      saved.receipt?.collectedBySub === actor &&
      saved.codeDigest === digest &&
      saved.version === version;
    if (row.status === 'COLLECTED') {
      if (action === 'REDEEM' && replay(row)) return { item: project(row, staff, now), idempotentReplay: true };
      throw new DomainError('ALREADY_COLLECTED', 'Recovery already collected.');
    }
    if (row.status !== 'APPROVED' || row.version !== input.expectedVersion) return stale();
    if (now < Date.parse(row.pickupWindow.startsAt) || now >= Date.parse(row.pickupWindow.endsAt))
      throw new DomainError('PICKUP_WINDOW_CLOSED', 'Recovery pickup is not open.');
    if (!school.pickupSites.some((s) => s.siteId === row.pickupSite.siteId)) return denied();
    const { allocation } = await eligible(repo, staff, row.campaignId, row.studentId, now);
    if (allocation.grainGrams !== row.grainGrams) return stale();
    if (action === 'CHECK') return { studentRef: row.studentRef, grainGrams: row.grainGrams };
    const saved = RecoverySchema.parse({
      ...row,
      version,
      status: 'COLLECTED',
      stockReserved: false,
      requestKey: key,
      receipt: {
        receiptId: 'recovery-' + randomUUID(),
        collectedAt: at,
        collectedBySub: actor,
        grainGrams: row.grainGrams,
      },
    });
    const stock = row.stockReserved
      ? { schoolId, siteId: row.pickupSite.siteId, kind: 'collect' as const, grams: row.grainGrams }
      : undefined;
    const notification = sms && saved.receipt
      ? newJob(sms.mode, 'recovery', schoolId, saved, saved.pickupSite, saved.receipt)
      : undefined;
    if (await repo.saveRecovery(saved, stock, notification)) return { item: project(saved, staff, now), idempotentReplay: false };
    const current = await repo.getRecovery(schoolId, row.id);
    if (current && replay(current)) return { item: project(current, staff, now), idempotentReplay: true };
    return stale();
  }
  if (input.expectedVersion !== row.version) return stale();
  if (action === 'PASS') {
    assertStaffAuthorized(staff, 'recovery:request', school);
    if (!secretPort || recoveryStatus(row, now) !== 'APPROVED' || !row.passId || !row.codeDigest)
      return stale();
    return signFamilyToken({
      secret: await secretPort.getSigningSecret(),
      campaignId: row.passId,
      codeDigest: row.codeDigest,
      pickupWindowEndsAtIso: row.pickupWindow.endsAt,
    });
  }
  assertStaffAuthorized(staff, 'recovery:decide', school);
  if (row.requestedBy === actor) return denied();
  if (action === 'RELEASE') {
    if (recoveryStatus(row, now) !== 'EXPIRED' || !row.stockReserved) return stale();
    return commit({ ...row, status: 'EXPIRED', stockReserved: false, version, decidedBy: actor, decidedAt: at },
      { schoolId, siteId: row.pickupSite.siteId, kind: 'release', grams: row.grainGrams });
  }
  if (recoveryStatus(row, now) !== 'REQUESTED') return stale();
  const decision = { ...row, decidedBy: actor, decidedAt: at, version };
  if (input.action === 'DECLINE')
    return commit({ ...decision, status: 'DECLINED', reason: input.reason });
  const file = await repo.getFile(schoolId, row.fileId);
  if (
    file?.purpose !== 'RECOVERY_ORDER' ||
    file.status !== 'READY' ||
    file.s3VersionId !== row.fileVersion
  )
    return stale();
  const { allocation, site } = await eligible(repo, staff, row.campaignId, row.studentId, now);
  if (
    row.grainGrams !== allocation.grainGrams ||
    site.siteId !== row.pickupSite.siteId ||
    !school.pickupSites.some((s) => s.siteId === site.siteId)
  )
    return stale();
  if (!secretPort) throw new Error('Missing signing secret');
  const secret = await secretPort.getSigningSecret();
  // Each new approval rotates the code and invalidates every previous family link.
  const passId = [
    'recovery',
    Buffer.from(schoolId).toString('base64url'),
    row.id,
    randomUUID(),
  ].join(':');
  const code = derivePickupCode({
    secret,
    campaignId: passId,
    studentId: row.studentId,
    counter: 0,
  });
  const codeDigest = computeCodeDigest({ secret, campaignId: passId, code });
  return commit({ ...decision, status: 'APPROVED', passId, codeDigest, stockReserved: true },
    { schoolId, siteId: row.pickupSite.siteId, kind: 'reserve', grams: row.grainGrams });
}

// Called only after signature and expiry verification by the family handler.
export async function recoveryFamilyPass(repo: PoshanPassRepository, claims: FamilyTokenClaims) {
  const [, encoded, id] = claims.cid.split(':');
  const row =
    encoded && id
      ? await repo.getRecovery(Buffer.from(encoded, 'base64url').toString(), id)
      : undefined;
  if (
    !row ||
    row.passId !== claims.cid ||
    row.codeDigest !== claims.pid ||
    !['APPROVED', 'COLLECTED'].includes(row.status)
  )
    throw new DomainError('PASS_UNAVAILABLE', 'This recovery link is unavailable.');
  const campaign = {
    campaignId: claims.cid,
    state: 'PUBLISHED' as const,
    pickupWindow: row.pickupWindow,
    pickupSite: row.pickupSite,
    snapshot: { approvedWorkingDates: row.dates },
  };
  const pass = {
    studentId: row.studentId,
    derivationCounter: 0,
    grainGrams: row.grainGrams,
    band: row.band,
    materialCostPaise: null,
    state: row.receipt ? ('COLLECTED' as const) : ('ISSUED' as const),
    receipt: row.receipt,
  };
  return [campaign, pass] as const;
}
