import { DomainError } from './errors.js';
import { assertStaffAuthorized } from './permissions.js';
import type {
  ApprovalOrder,
  Campaign,
  CampaignSnapshot,
  CampaignState,
  NoticeRecord,
  StaffAssignment,
} from './schemas.js';

export type CampaignAction = 'submit' | 'return' | 'approve' | 'publish' | 'cancel' | 'close';

const ALLOWED_TRANSITIONS: Record<CampaignState, Readonly<Partial<Record<CampaignAction, CampaignState>>>> = {
  DRAFT: {
    submit: 'IN_REVIEW',
  },
  IN_REVIEW: {
    return: 'DRAFT',
    approve: 'APPROVED',
  },
  APPROVED: {
    publish: 'PUBLISHED',
    cancel: 'CANCELLED',
  },
  PUBLISHED: {
    cancel: 'CANCELLED',
    close: 'CLOSED',
  },
  CLOSED: {},
  CANCELLED: {},
};

export function assertExpectedVersion(currentVersion: number, expectedVersion: number): void {
  if (currentVersion !== expectedVersion) {
    throw new DomainError(
      'STALE_VERSION',
      `Campaign version mismatch: expected ${expectedVersion}, actual ${currentVersion}. Reload the latest campaign state.`,
    );
  }
}

export function assertSourcesFreshForSnapshot(
  snapshot: CampaignSnapshot,
  notice: NoticeRecord,
  approval: ApprovalOrder,
): void {
  if (
    notice.noticeId !== snapshot.noticeId ||
    notice.fileId !== snapshot.noticeFileId ||
    notice.updatedAt !== snapshot.noticeUpdatedAt
  ) {
    throw new DomainError(
      'STALE_VERSION',
      'Closure notice changed after the draft was snapshot. Return to draft and recalculate.',
    );
  }
  if (approval.approvalId !== snapshot.approvalId || approval.fileId !== snapshot.approvalFileId) {
    throw new DomainError(
      'STALE_VERSION',
      'Approval order changed after the draft was snapshot. Return to draft and recalculate.',
    );
  }
  if (notice.status !== 'CONFIRMED' || approval.status !== 'VERIFIED') {
    throw new DomainError(
      'INSUFFICIENT_AUTHORITY',
      'Both closure notice and approval order must remain verified.',
    );
  }
}

export interface TransitionCampaignInput {
  campaign: Campaign;
  actor: StaffAssignment;
  action: CampaignAction;
  expectedVersion: number;
  nowUtc: string;
  reason?: string;
  notice?: NoticeRecord;
  approval?: ApprovalOrder;
}

export interface TransitionCampaignResult {
  campaign: Campaign;
  idempotentReplay: boolean;
  releaseReservedDates: boolean;
}

/**
 * Pure campaign state transition validator and updater.
 * Enforces optimistic version checks, scoped permissions, distinct approver identity,
 * and source freshness before state mutation.
 */
export function transitionCampaign(input: TransitionCampaignInput): TransitionCampaignResult {
  const { campaign, actor, action, expectedVersion, nowUtc, reason, notice, approval } = input;

  // Idempotent retry for publish on an already PUBLISHED campaign (handles lost-response retries)
  if (action === 'publish' && campaign.state === 'PUBLISHED') {
    assertStaffAuthorized(actor, 'campaign:publish', {
      districtId: campaign.districtId,
      schoolId: campaign.schoolId,
    });
    if (expectedVersion !== campaign.version && expectedVersion !== campaign.version - 1) {
      assertExpectedVersion(campaign.version, expectedVersion);
    }
    return {
      campaign,
      idempotentReplay: true,
      releaseReservedDates: false,
    };
  }

  assertExpectedVersion(campaign.version, expectedVersion);

  const nextState = ALLOWED_TRANSITIONS[campaign.state][action];
  if (!nextState) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `Cannot perform "${action}" when campaign is in state ${campaign.state}.`,
    );
  }

  assertStaffAuthorized(actor, `campaign:${action}`, {
    districtId: campaign.districtId,
    schoolId: campaign.schoolId,
    ...(campaign.submittedBySub ? { submittedBySub: campaign.submittedBySub } : {}),
  });

  if (action === 'submit') {
    if (!campaign.snapshot) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Campaign cannot be submitted without a calculated allocation snapshot.',
      );
    }
    return {
      campaign: {
        ...campaign,
        state: nextState,
        version: campaign.version + 1,
        submittedBySub: actor.cognitoSub,
        submittedAt: nowUtc,
      },
      idempotentReplay: false,
      releaseReservedDates: false,
    };
  }

  if (action === 'return') {
    if (!reason || reason.trim().length === 0) {
      throw new DomainError('VALIDATION_ERROR', 'A return reason is required.', [
        { field: 'reason', message: 'Provide a reason for returning the draft.' },
      ]);
    }
    const { submittedBySub: _sub, submittedAt: _sat, ...rest } = campaign;
    return {
      campaign: {
        ...rest,
        state: nextState,
        version: campaign.version + 1,
      },
      idempotentReplay: false,
      releaseReservedDates: false,
    };
  }

  if (action === 'approve') {
    if (!campaign.snapshot) {
      throw new DomainError('VALIDATION_ERROR', 'Submitted campaign snapshot is missing.');
    }
    if (!campaign.submittedBySub) {
      throw new DomainError(
        'INSUFFICIENT_AUTHORITY',
        'Campaign submission identity is missing; resubmit before approval.',
      );
    }
    if (!notice || !approval) {
      throw new DomainError(
        'INSUFFICIENT_AUTHORITY',
        'Both verified notice and separate approval order are required for approval.',
      );
    }
    assertSourcesFreshForSnapshot(campaign.snapshot, notice, approval);

    return {
      campaign: {
        ...campaign,
        state: nextState,
        version: campaign.version + 1,
        approvedBySub: actor.cognitoSub,
        approvedAt: nowUtc,
      },
      idempotentReplay: false,
      releaseReservedDates: false,
    };
  }

  if (action === 'publish') {
    if (!campaign.snapshot) {
      throw new DomainError('VALIDATION_ERROR', 'Approved campaign snapshot is missing.');
    }
    return {
      campaign: {
        ...campaign,
        state: nextState,
        version: campaign.version + 1,
        publishedAt: nowUtc,
        issuedCount: campaign.snapshot.totalStudents,
      },
      idempotentReplay: false,
      releaseReservedDates: false,
    };
  }

  if (action === 'cancel') {
    if (!reason || reason.trim().length === 0) {
      throw new DomainError('VALIDATION_ERROR', 'A cancellation reason is required.', [
        { field: 'reason', message: 'Provide a reason for cancellation.' },
      ]);
    }
    return {
      campaign: {
        ...campaign,
        state: nextState,
        version: campaign.version + 1,
        cancelledAt: nowUtc,
        cancelledBySub: actor.cognitoSub,
        cancelReason: reason.trim(),
      },
      idempotentReplay: false,
      // Release covered dates only if zero passes have been collected
      releaseReservedDates: campaign.collectedCount === 0,
    };
  }

  // action === 'close'
  if (Date.parse(nowUtc) < Date.parse(campaign.pickupWindow.endsAt)) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      'This campaign can only be closed after its pickup window ends. To stop pickups now, cancel it instead.',
    );
  }
  return {
    campaign: {
      ...campaign,
      state: nextState,
      version: campaign.version + 1,
      closedAt: nowUtc,
      closedBySub: actor.cognitoSub,
    },
    idempotentReplay: false,
    releaseReservedDates: false,
  };
}
