// Response envelope and stable error codes for the public API and MCP:
//   success  { data, meta? }    error  { error: { code, message, details?, request_id, docs } }
// Codes are part of the contract: clients branch on `code`, never `message`. Add codes, never rename.
import { OpError } from '@/lib/ops/types';

export type ApiErrorCode =
  | 'unauthorized'
  | 'invalid_key'
  | 'forbidden'
  | 'insufficient_scope'
  | 'workspace_required'
  | 'workspace_not_found'
  | 'upgrade_required'
  | 'insufficient_credits'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'validation_error'
  | 'not_found'
  | 'method_not_allowed'
  | 'conflict'
  | 'idempotency_conflict'
  | 'payload_too_large'
  | 'gone'
  | 'unprocessable'
  | 'internal'
  | 'unavailable'
  | 'upstream_timeout'
  | 'needs_connection';

export const ERROR_STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  invalid_key: 401,
  forbidden: 403,
  insufficient_scope: 403,
  workspace_required: 400,
  workspace_not_found: 404,
  upgrade_required: 403,
  insufficient_credits: 402,
  rate_limited: 429,
  quota_exceeded: 429,
  validation_error: 422,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  idempotency_conflict: 409,
  payload_too_large: 413,
  gone: 410,
  unprocessable: 422,
  internal: 500,
  unavailable: 503,
  upstream_timeout: 504,
  needs_connection: 424,
};

const DOCS_BASE = 'https://orchly.ai/help/api';

export class ApiError extends Error {
  constructor(public code: ApiErrorCode, message: string, public details?: unknown, public headers?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
  }
  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

export function errorBody(code: ApiErrorCode, message: string, requestId: string, details?: unknown) {
  return {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      request_id: requestId,
      docs: `${DOCS_BASE}/errors#${code}`,
    },
  };
}

/** A dependency (auth, database, Tinybird) is down: retryable, never the caller's fault. */
export function unavailable(what: string, retryAfterSeconds = 5): ApiError {
  return new ApiError('unavailable', `${what} is not responding. Retry shortly.`, undefined, { 'Retry-After': String(retryAfterSeconds) });
}

/**
 * Any error from the layers underneath (ops, tracking, documents, brain) as an ApiError. Anything
 * unrecognised is left alone and becomes a 500 with the details logged, never shown.
 */
export function toApiError(e: unknown): ApiError | null {
  if (e instanceof ApiError) return e;
  if (e instanceof OpError) {
    const code: ApiErrorCode = e.code === 'limit_reached' ? 'upgrade_required'
      : e.code === 'not_found' ? 'not_found'
      : e.code === 'forbidden' ? 'forbidden'
      : e.code === 'conflict' ? 'conflict'
      : e.code === 'quota_exceeded' ? 'quota_exceeded'
      : e.code === 'unavailable' ? 'unavailable'
      : e.code === 'upstream_timeout' ? 'upstream_timeout'
      : e.code === 'needs_connection' ? 'needs_connection'
      : 'validation_error';
    const retry = code === 'unavailable' ? { 'Retry-After': '5' } : code === 'upstream_timeout' ? { 'Retry-After': '10' } : undefined;
    return new ApiError(code, e.fix ? `${e.message} ${e.fix}` : e.message, undefined, retry);
  }
  // Errors that carry one of our codes (DocumentError and friends).
  const code = (e as { code?: unknown })?.code;
  if (typeof code === 'string' && code in ERROR_STATUS && e instanceof Error) {
    return new ApiError(code as ApiErrorCode, e.message);
  }
  return null;
}

/** Rethrow a lower-layer error as an ApiError. For `.catch(asApiError)`. */
export function asApiError(e: unknown): never {
  throw toApiError(e) ?? e;
}
