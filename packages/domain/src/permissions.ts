import { DomainError } from './errors.js';
import type { StaffAssignment, StaffRole } from './schemas.js';

export type StaffAction =
  | 'notice:upload'
  | 'notice:verify'
  | 'campaign:draft'
  | 'campaign:submit'
  | 'campaign:return'
  | 'campaign:approve'
  | 'campaign:publish'
  | 'campaign:cancel'
  | 'campaign:close'
  | 'campaign:passes:list'
  | 'follow-ups:summary'
  | 'follow-ups:list'
  | 'follow-ups:write'
  | 'pickup:lookup'
  | 'pickup:redeem'
  | 'recovery:request'
  | 'recovery:decide'
  | 'report:view';

const ROLE_ACTIONS: Record<StaffRole, ReadonlySet<StaffAction>> = {
  COORDINATOR: new Set<StaffAction>([
    'notice:upload',
    'notice:verify',
    'campaign:draft',
    'campaign:submit',
    'campaign:publish',
    'campaign:passes:list',
    'follow-ups:summary',
    'follow-ups:list',
    'follow-ups:write',
    'recovery:request',
    'report:view',
  ]),
  APPROVER: new Set<StaffAction>([
    'campaign:return',
    'campaign:approve',
    'campaign:cancel',
    'campaign:close',
    'recovery:decide',
    'follow-ups:summary',
    'report:view',
  ]),
  OPERATOR: new Set<StaffAction>(['pickup:lookup', 'pickup:redeem']),
};

export interface ScopedResourceContext {
  districtId: string;
  schoolId: string;
  pickupSiteId?: string;
  submittedBySub?: string;
}

/**
 * Enforces staff activity, role permission, district/school/site scoping, and distinct-approver rules.
 */
export function assertStaffAuthorized(
  staff: StaffAssignment,
  action: StaffAction,
  resource: ScopedResourceContext,
): void {
  if (!staff.active) {
    throw new DomainError('FORBIDDEN', 'Staff assignment is inactive.');
  }

  if (!ROLE_ACTIONS[staff.role].has(action)) {
    throw new DomainError(
      'INSUFFICIENT_AUTHORITY',
      `Role ${staff.role} is not authorised to perform ${action}.`,
    );
  }

  if (staff.districtId !== resource.districtId) {
    throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this district.');
  }

  if (staff.schoolId !== resource.schoolId) {
    throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
  }

  if (staff.role === 'OPERATOR') {
    if (!staff.pickupSiteId || !resource.pickupSiteId || staff.pickupSiteId !== resource.pickupSiteId) {
      throw new DomainError('FORBIDDEN', 'Operator is not assigned to this pickup site.');
    }
  }

  if (action === 'campaign:approve' && resource.submittedBySub) {
    if (staff.cognitoSub === resource.submittedBySub) {
      throw new DomainError(
        'INSUFFICIENT_AUTHORITY',
        'Approver must be a distinct staff identity from the coordinator who submitted the campaign.',
      );
    }
  }
}
