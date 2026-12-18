import type { ApiError } from '@poshanpass/domain';

export class ApiClientError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly requestId: string;
  readonly issues: ApiError['issues'];

  constructor(statusCode: number, payload: ApiError) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.code = payload.code;
    this.requestId = payload.requestId;
    this.issues = payload.issues;
  }
}

export function getApiOrigin(): string {
  return import.meta.env.VITE_API_ORIGIN ?? 'http://127.0.0.1:8787';
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };

  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  let bodyString: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyString = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(`${getApiOrigin()}${path}`, {
      method: options.method ?? 'GET',
      signal: options.signal ?? null,
      headers,
      ...(bodyString !== undefined ? { body: bodyString } : {}),
    });
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }

  const text = await res.text();
  const parsed = text.length > 0 ? (JSON.parse(text) as unknown) : {};

  if (!res.ok) {
    const err = parsed as Partial<ApiError>;
    throw new ApiClientError(res.status, {
      code: err.code ?? 'HTTP_ERROR',
      message: err.message ?? `Request failed (${res.status})`,
      requestId: err.requestId ?? 'unknown',
      ...(err.issues ? { issues: err.issues } : {}),
    });
  }

  return parsed as T;
}
