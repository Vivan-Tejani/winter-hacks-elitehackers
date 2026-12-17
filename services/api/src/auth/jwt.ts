import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DomainError, type StaffAssignment } from '@poshanpass/domain';
import type { PoshanPassRepository } from '../repos/types.js';

export const REQUIRED_STAFF_SCOPE = 'poshanpass-api/staff';

export interface AuthContext {
  cognitoSub: string;
  scopes: string[];
  staff: StaffAssignment;
}

type JwtAuthorizerShape = {
  jwt?: {
    claims?: Record<string, unknown>;
    scopes?: string[];
  };
};

function parseScopes(rawScopes: unknown, claims: Record<string, unknown>): string[] {
  if (Array.isArray(rawScopes)) {
    return rawScopes.filter((s): s is string => typeof s === 'string');
  }
  const scopeClaim = claims['scope'];
  if (typeof scopeClaim === 'string') {
    return scopeClaim.split(/\s+/).filter(Boolean);
  }
  return [];
}

/**
 * Extracts verified identity from API Gateway JWT authorizer context (or explicit local dev mode).
 * Local dev tokens are strictly blocked when running inside AWS Lambda.
 */
export function extractIdentity(
  event: APIGatewayProxyEventV2,
  options: { localAuthMode?: boolean } = {},
): { cognitoSub: string; scopes: string[] } {
  const authorizer = (event.requestContext as { authorizer?: JwtAuthorizerShape }).authorizer;
  const jwt = authorizer?.jwt;

  if (jwt?.claims) {
    const sub = jwt.claims['sub'];
    if (typeof sub !== 'string' || sub.length === 0) {
      throw new DomainError('UNAUTHORIZED', 'Missing subject claim in token.');
    }
    const scopes = parseScopes(jwt.scopes, jwt.claims);
    if (!scopes.includes(REQUIRED_STAFF_SCOPE)) {
      throw new DomainError('FORBIDDEN', `Token missing required scope ${REQUIRED_STAFF_SCOPE}.`);
    }
    return { cognitoSub: sub, scopes };
  }

  const runningInLambda = Boolean(process.env['AWS_LAMBDA_FUNCTION_NAME']);
  if (options.localAuthMode && !runningInLambda) {
    const authHeader = event.headers['authorization'] ?? event.headers['Authorization'];
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer dev:')) {
      const sub = authHeader.slice('Bearer dev:'.length).trim();
      if (sub.length > 0) {
        return { cognitoSub: sub, scopes: [REQUIRED_STAFF_SCOPE] };
      }
    }
  }

  throw new DomainError('UNAUTHORIZED', 'Valid staff authentication token is required.');
}

/**
 * Authenticates the caller and loads their active StaffAssignment on every staff request.
 */
export async function authenticateStaffRequest(
  event: APIGatewayProxyEventV2,
  repo: PoshanPassRepository,
  options: { localAuthMode?: boolean } = {},
): Promise<AuthContext> {
  const { cognitoSub, scopes } = extractIdentity(event, options);
  const staff = await repo.getStaffAssignment(cognitoSub);

  if (!staff) {
    throw new DomainError('FORBIDDEN', 'Staff assignment not found for authenticated user.');
  }
  if (!staff.active) {
    throw new DomainError('FORBIDDEN', 'Staff assignment is inactive.');
  }

  return { cognitoSub, scopes, staff };
}
