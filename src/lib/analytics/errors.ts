/**
 * Typed errors of the analytics layer. A parameter error is the caller's fault and maps to HTTP 400,
 * as Tinybird answers a bad or missing endpoint parameter; a template error means a .pipe file uses
 * something the renderer does not implement, and is a bug to fix here, never a user error.
 */

/** A required parameter is missing, or a value does not fit its declared type. */
export class PipeParamError extends Error {
  readonly status = 400;
  constructor(
    readonly pipe: string,
    message: string,
    readonly params: string[] = [],
  ) {
    super(`${pipe}: ${message}`);
    this.name = 'PipeParamError';
  }
}

/** The pipe's template cannot be rendered: unsupported syntax, an unknown function, a bad reference. */
export class PipeTemplateError extends Error {
  constructor(
    readonly pipe: string,
    message: string,
  ) {
    super(`${pipe}: ${message}`);
    this.name = 'PipeTemplateError';
  }
}

/** An analytics backend answered with an error (HTTP status when it has one). */
export class AnalyticsQueryError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
  ) {
    super(message);
    this.name = 'AnalyticsQueryError';
  }
}
