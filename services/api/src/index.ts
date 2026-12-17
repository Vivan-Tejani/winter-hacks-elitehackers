import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { DEFAULT_TIMEZONE, type ApiError } from '@poshanpass/domain';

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
): APIGatewayProxyStructuredResultV2 {
  return jsonResponse(statusCode, error);
}

/**
 * Baseline health handler confirming service wiring and Node 24 runtime readiness.
 */
export async function healthHandler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> {
  return jsonResponse(200, {
    ok: true,
    service: 'poshanpass-api',
    timezone: DEFAULT_TIMEZONE,
    requestId: event.requestContext.requestId,
  });
}
