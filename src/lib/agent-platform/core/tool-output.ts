/**
 * Bounds every tool result before the model sees it. A large result is re-sent on every later turn,
 * replayed from each Inngest step and stored in `agent_threads.state` (one `agent_messages.parts` row
 * measured 801KB). The cap lives in the adapter, not each tool, so a new tool cannot ship unbounded.
 * Every cut is announced in `truncated`: a silently shortened list makes the model misreport totals.
 */
import { TOOL_MAX_CHARS, TOOL_MAX_FIELD_CHARS, TOOL_MAX_ROWS } from './budget';
import type { ToolResult } from '../types';

export interface TruncationReport {
  /** Human-readable notes, one per cut, written for the model to read and relay honestly. */
  notes: string[];
  /** Approximate serialized size after capping, so a caller can log growth over time. */
  bytes: number;
}

export interface CapOptions {
  maxChars?: number;
  maxRows?: number;
  maxFieldChars?: number;
}

const ELLIPSIS = '\n...[truncated]';

function capString(s: string, limit: number, path: string, notes: string[]): string {
  if (s.length <= limit) return s;
  notes.push(`${path}: text cut from ${s.length.toLocaleString()} to ${limit.toLocaleString()} characters`);
  return s.slice(0, limit) + ELLIPSIS;
}

/**
 * One recursive pass applying the row and field limits.
 *
 * Depth-limited because a tool result is data, not a graph: anything nested more than a handful of
 * levels deep is a payload we should not be handing a language model whole, and chasing it risks a
 * cycle. Past the limit the subtree is replaced by a marker rather than dropped silently.
 */
function walk(
  value: unknown,
  opts: Required<CapOptions>,
  notes: string[],
  path: string,
  depth: number,
): unknown {
  if (depth > 8) return '[nested data omitted]';
  if (typeof value === 'string') return capString(value, opts.maxFieldChars, path, notes);
  if (value === null || typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    const kept = value.length > opts.maxRows ? value.slice(0, opts.maxRows) : value;
    if (value.length > opts.maxRows) {
      notes.push(
        `${path}: showing the first ${opts.maxRows} of ${value.length.toLocaleString()} rows. ` +
        'Narrow the date range or filters to see the rest, and say the list is partial when you report it.',
      );
    }
    return kept.map((v, i) => walk(v, opts, notes, `${path}[${i}]`, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = walk(v, opts, notes, path ? `${path}.${k}` : k, depth + 1);
  }
  return out;
}

/**
 * Cap one tool result. Pure, so it can be tested without a database or a model.
 *
 * `ok` and `error` are never touched: a failure message is small and is the one thing a caller
 * must always receive intact.
 */
export function capToolResult(result: ToolResult, options: CapOptions = {}): ToolResult & { truncated?: TruncationReport } {
  const opts: Required<CapOptions> = {
    maxChars: options.maxChars ?? TOOL_MAX_CHARS,
    maxRows: options.maxRows ?? TOOL_MAX_ROWS,
    maxFieldChars: options.maxFieldChars ?? TOOL_MAX_FIELD_CHARS,
  };
  if (result?.data == null) return result;

  const notes: string[] = [];
  let data = walk(result.data, opts, notes, '', 0);

  /*
   * Second pass, only if the whole envelope is still oversized.
   *
   * A result can pass every individual limit and still be enormous: 200 rows of 40 short fields is
   * within both caps and well over the total. Rather than guess a tighter field cap, halve the row
   * allowance until it fits or we run out of room. This converges in a few iterations and keeps the
   * SHAPE of the data (the model can still see the columns) instead of shredding every string.
   */
  let serialized = safeStringify(data);
  let rows = opts.maxRows;
  while (serialized.length > opts.maxChars && rows > 5) {
    rows = Math.floor(rows / 2);
    const pass: string[] = [];
    data = walk(result.data, { ...opts, maxRows: rows }, pass, '', 0);
    serialized = safeStringify(data);
    if (serialized.length <= opts.maxChars) {
      notes.length = 0;
      notes.push(...pass);
    }
  }

  /*
   * Last resort: the result is one enormous scalar (a scraped page body, an HTML error page).
   * Cut the largest string field hard enough to fit rather than returning something that will
   * blow the context window on the next turn.
   */
  if (serialized.length > opts.maxChars) {
    const pass: string[] = [];
    data = walk(result.data, { ...opts, maxRows: rows, maxFieldChars: Math.max(500, Math.floor(opts.maxChars / 2)) }, pass, '', 0);
    serialized = safeStringify(data);
    notes.length = 0;
    notes.push(...pass);
  }

  if (!notes.length) return result;
  return {
    ...result,
    data,
    truncated: { notes, bytes: serialized.length },
  };
}

/** JSON.stringify that survives cycles and BigInt rather than throwing inside a tool return. */
function safeStringify(v: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(v, (_k, val) => {
      if (typeof val === 'bigint') return val.toString();
      if (val && typeof val === 'object') {
        if (seen.has(val as object)) return '[circular]';
        seen.add(val as object);
      }
      return val;
    }) ?? '';
  } catch {
    return '';
  }
}
