/**
 * A refusal a route handler throws, answered as `{ error: message, code }` with `status`. Kept apart
 * from route(), which is server-only, so library errors that the browser also imports can extend it.
 */
export class RouteError extends Error {
  constructor(public status: number, message: string, public code: string = codeFor(status)) {
    super(message);
    this.name = 'RouteError';
  }
}

function codeFor(status: number): string {
  switch (status) {
    case 400: return 'invalid_input';
    case 401: return 'unauthorized';
    case 402: return 'payment_required';
    case 403: return 'forbidden';
    case 404: return 'not_found';
    case 409: return 'conflict';
    case 429: return 'rate_limited';
    default: return status >= 500 ? 'internal' : 'error';
  }
}
