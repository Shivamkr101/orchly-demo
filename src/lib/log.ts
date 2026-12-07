/**
 * Server logging: one JSON line per event in production (searchable by workspace_id, run_id, route),
 * readable in development. Lines get the same secret redaction as error reports, and an error-level
 * call is sent to PostHog Error Tracking once per error, so a caught-and-logged failure is visible.
 * LOG_LEVEL sets the floor (debug < info < warn < error); default info in production, debug elsewhere.
 */
import { captureServerError, redact, type ErrorContext } from '@/lib/observability/capture-error';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Context carried by a child logger. The named keys are the ones worth filtering on. */
export interface LogContext {
  workspace_id?: string | null;
  run_id?: string | null;
  route?: string;
  [key: string]: unknown;
}

type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  /**
   * `err` is the thrown value, whatever it is. It is serialized and reported to PostHog once per
   * error object. The promise settles when the report is sent: await it where the function may be
   * frozen right after (a route's final response), ignore it anywhere else. It never rejects.
   */
  error(msg: string, err?: unknown, fields?: LogFields): Promise<void>;
  child(context: LogContext): Logger;
}

export interface LoggerOptions {
  format?: 'json' | 'pretty';
  level?: LogLevel;
  /** Where lines go. Defaults to the console method for the level. */
  sink?: (level: LogLevel, line: string) => void;
  /** Where error-level calls are reported. Defaults to captureServerError. */
  capture?: (error: unknown, context: ErrorContext) => void | Promise<void>;
}

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Keys whose value is a credential no matter what it looks like. `token` only as the last word, so
 * accessToken and refresh_token are masked but input_tokens and token_count (LLM usage) are not.
 */
const SECRET_KEY = /(pass(word|wd)?|secret|api[_-]?key|authorization|cookie|signature|credential|private[_-]?key|token$)/i;

const MAX_DEPTH = 6;
const MAX_STRING = 4000;

function serializeError(e: Error, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = { name: e.name, message: redact(e.message) };
  if (e.stack) out.stack = redact(e.stack);
  const code = (e as { code?: unknown }).code;
  if (code !== undefined) out.code = code;
  if (e.cause !== undefined && depth < MAX_DEPTH) out.cause = clean(e.cause, depth + 1);
  return out;
}

/** A JSON-safe, redacted copy: secrets masked by key and by shape, errors expanded, cycles cut. */
function clean(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    const s = redact(value);
    return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}...[${s.length - MAX_STRING} more]` : s;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value instanceof Error) return serializeError(value, depth);
  if (value instanceof Date) return Number.isFinite(+value) ? value.toISOString() : String(value);
  if (depth >= MAX_DEPTH) return '[depth]';
  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1, seen));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k) && v !== null && v !== undefined && typeof v !== 'boolean') {
        out[k] = '[redacted]';
        continue;
      }
      const c = clean(v, depth + 1, seen);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return String(value);
}

// Errors already reported, so a failure logged at two layers is one PostHog issue, not two.
const reported = new WeakSet<object>();

/**
 * The PostHog properties for an error-level call: `source` (context.source, else the route), the
 * workspace and person, and every other primitive field from the context and the call.
 */
function errorContext(msg: string, context: LogContext, fields: LogFields | undefined): ErrorContext {
  const all: Record<string, unknown> = { ...context, ...fields };
  const { source, route, workspace_id, workspaceId, distinct_id, distinctId, ...rest } = all;
  const out: ErrorContext = { source: String(source ?? route ?? 'log'), log_message: msg };
  if (route !== undefined && route !== out.source) out.route = String(route);
  const ws = workspace_id ?? workspaceId;
  if (typeof ws === 'string') out.workspaceId = ws;
  const who = distinct_id ?? distinctId;
  if (typeof who === 'string') out.distinctId = who;
  for (const [k, v] of Object.entries(rest)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function defaultSink(level: LogLevel, line: string): void {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function prettyLine(level: LogLevel, time: Date, msg: string, record: Record<string, unknown>): string {
  const { route, workspace_id, run_id, ...rest } = record;
  const tags = [route, workspace_id && `ws:${String(workspace_id).slice(0, 8)}`, run_id && `run:${String(run_id).slice(0, 8)}`]
    .filter(Boolean)
    .map((t) => `[${t}]`)
    .join(' ');
  const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
  return `${time.toISOString().slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${tags ? `${tags} ` : ''}${msg}${extra}`;
}

function envLevel(): LogLevel {
  const v = (process.env.LOG_LEVEL || '').toLowerCase();
  if (v in RANK) return v as LogLevel;
  return process.env.NODE_ENV === 'production' ? 'info' : 'debug';
}

export function createLogger(context: LogContext = {}, options: LoggerOptions = {}): Logger {
  const format = options.format ?? (process.env.NODE_ENV === 'production' ? 'json' : 'pretty');
  const floor = RANK[options.level ?? envLevel()];
  const sink = options.sink ?? defaultSink;
  const capture = options.capture ?? captureServerError;

  function write(level: LogLevel, msg: string, fields: LogFields | undefined, err?: unknown): void {
    if (RANK[level] < floor) return;
    try {
      const time = new Date();
      const record = clean({ ...context, ...fields, ...(err !== undefined ? { err } : {}) }) as Record<string, unknown>;
      const text = redact(msg);
      const line = format === 'json'
        ? JSON.stringify({ level, time: time.toISOString(), msg: text, ...record })
        : prettyLine(level, time, text, record);
      sink(level, line);
    } catch {
      // Logging must never be the thing that fails a request.
    }
  }

  return {
    debug: (msg, fields) => write('debug', msg, fields),
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error(msg, err, fields) {
      write('error', msg, fields, err);
      const key = err instanceof Error ? err : null;
      if (key && reported.has(key)) return Promise.resolve();
      if (key) reported.add(key);
      try {
        return Promise.resolve(capture(err ?? new Error(msg), errorContext(msg, context, fields))).catch(() => {});
      } catch {
        return Promise.resolve();
      }
    },
    child: (extra) => createLogger({ ...context, ...extra }, options),
  };
}

/** The process logger. Use `log.child({ route, workspace_id, run_id })` to carry context. */
export const log: Logger = createLogger();
