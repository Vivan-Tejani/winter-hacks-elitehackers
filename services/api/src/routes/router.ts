import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import {
  DEFAULT_TIMEZONE,
  DomainError,
  toApiError,
  type ApiError,
} from '@poshanpass/domain';
import { authenticateStaffRequest } from '../auth/jwt.js';
import type { PoshanPassRepository } from '../repos/types.js';

export function jsonResponse(
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
    body: JSON.stringify(body),
  };
}

export function errorResponse(
  statusCode: number,
  error: ApiError,
  headers: Record<string, string> = {},
): APIGatewayProxyStructuredResultV2 {
  return jsonResponse(statusCode, error, headers);
}

export interface StaffHandlerDeps {
  repo: PoshanPassRepository;
  localAuthMode?: boolean;
}

function getMethodAndPath(event: APIGatewayProxyEventV2): { method: string; path: string } {
  const method = (event.requestContext.http?.method ?? 'GET').toUpperCase();
  const path = event.rawPath || '/';
  return { method, path };
}

function safeDecodePathParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Malformed path parameter.');
  }
}

/**
 * Creates the staff HTTP API handler (also used for /v1/health).
 */
export function createStaffHttpHandler(deps: StaffHandlerDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const requestId = event.requestContext.requestId || 'local-req';
    const { method, path } = getMethodAndPath(event);

    try {
      if (method === 'GET' && path === '/v1/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'poshanpass-api',
          timezone: DEFAULT_TIMEZONE,
          requestId,
        });
      }

      if (method === 'GET' && path === '/v1/me') {
        const auth = await authenticateStaffRequest(event, deps.repo, {
          ...(deps.localAuthMode !== undefined ? { localAuthMode: deps.localAuthMode } : {}),
        });
        const school = await deps.repo.getSchool(auth.staff.schoolId);
        return jsonResponse(200, {
          staff: auth.staff,
          school,
        });
      }

      const campaignsMatch = /^\/v1\/schools\/([^/]+)\/campaigns$/.exec(path);
      if (method === 'GET' && campaignsMatch) {
        const schoolId = safeDecodePathParam(campaignsMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, {
          ...(deps.localAuthMode !== undefined ? { localAuthMode: deps.localAuthMode } : {}),
        });

        if (auth.staff.schoolId !== schoolId) {
          throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
        }

        const rawLimit = event.queryStringParameters?.['limit'];
        const limit = rawLimit ? Number(rawLimit) : undefined;
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) {
          throw new DomainError('VALIDATION_ERROR', 'Query parameter "limit" must be an integer between 1 and 50.');
        }

        const cursor = event.queryStringParameters?.['cursor'] ?? null;
        const page = await deps.repo.listCampaignsBySchool(schoolId, {
          ...(limit !== undefined ? { limit } : {}),
          cursor,
        });

        // Operators only see PUBLISHED campaigns assigned to their pickup site
        const items =
          auth.staff.role === 'OPERATOR'
            ? page.items.filter(
                (c) =>
                  c.state === 'PUBLISHED' &&
                  Boolean(auth.staff.pickupSiteId) &&
                  c.pickupSite.siteId === auth.staff.pickupSiteId,
              )
            : page.items;

        return jsonResponse(200, {
          items,
          nextCursor: page.nextCursor,
        });
      }

      const rosterMatch = /^\/v1\/schools\/([^/]+)\/roster$/.exec(path);
      if (method === 'GET' && rosterMatch) {
        const schoolId = safeDecodePathParam(rosterMatch[1]!);
        const auth = await authenticateStaffRequest(event, deps.repo, {
          ...(deps.localAuthMode !== undefined ? { localAuthMode: deps.localAuthMode } : {}),
        });

        if (auth.staff.schoolId !== schoolId) {
          throw new DomainError('FORBIDDEN', 'Staff member is not assigned to this school.');
        }
        if (auth.staff.role !== 'COORDINATOR' && auth.staff.role !== 'APPROVER') {
          throw new DomainError(
            'INSUFFICIENT_AUTHORITY',
            `Role ${auth.staff.role} is not authorised to access school roster.`,
          );
        }

        const entries = await deps.repo.listRoster(schoolId);
        return jsonResponse(200, { items: entries });
      }

      throw new DomainError('NOT_FOUND', `Route ${method} ${path} not found.`);
    } catch (err) {
      const mapped = toApiError(err, requestId);
      return errorResponse(mapped.statusCode, mapped.body);
    }
  };
}

/**
 * Creates the public family HTTP API handler (Phase 5 expands token verification and Polly audio).
 */
export function createFamilyHttpHandler() {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const requestId = event.requestContext.requestId || 'local-req';
    const { method, path } = getMethodAndPath(event);
    const noStoreHeaders = { 'cache-control': 'no-store' };

    if (method === 'POST' && (path === '/v1/family/pass' || path === '/v1/family/audio')) {
      const mapped = toApiError(
        new DomainError('PASS_UNAVAILABLE', 'This pass link is not available.'),
        requestId,
      );
      return errorResponse(mapped.statusCode, mapped.body, noStoreHeaders);
    }

    const mapped = toApiError(new DomainError('NOT_FOUND', `Route ${method} ${path} not found.`), requestId);
    return errorResponse(mapped.statusCode, mapped.body, noStoreHeaders);
  };
}
