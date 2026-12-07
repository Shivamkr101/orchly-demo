/**
 * Endpoint parameters as callers pass them, and their wire form: what Tinybird receives in a query
 * string, and what the renderer must therefore render from so both backends see the same values.
 */

type PipeValue = string | number | boolean | string[] | undefined | null;
export type PipeParams = Record<string, PipeValue>;

/**
 * Undefined, null and '' are left out; arrays are comma-joined (Tinybird's Array() split). An empty
 * array is sent as '', so the parameter is still defined.
 */
export function toWireParams(params: PipeParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = Array.isArray(v) ? v.join(',') : String(v);
  }
  return out;
}
