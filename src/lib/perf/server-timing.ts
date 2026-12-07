/**
 * Server-Timing for API routes, so the Network panel (and RUM) shows where a request's time went.
 * The timer is ambient (node:async_hooks, so server-only): every queryPipe call during it adds to a
 * 'tb' metric without threading anything through helpers. 'tb' is summed across pipes, so parallel
 * pipes can exceed wall time. Outside a timed request recordTiming is a no-op.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { NextResponse } from 'next/server';

interface Metric { dur: number; count: number }

export interface ServerTiming {
  /** Await `task` and record its duration under `name` (repeat names are summed). */
  time<T>(name: string, task: Promise<T> | (() => Promise<T>)): Promise<T>;
  /** Add a measured duration by hand. */
  add(name: string, ms: number): void;
  /** The Server-Timing header value, including 'total' since serverTiming() was called. */
  header(): string;
  /** NextResponse.json(body, init) with the Server-Timing header set. */
  json<B>(body: B, init?: ResponseInit): NextResponse<B>;
}

const ambient = new AsyncLocalStorage<ServerTiming>();

/** Metric names must be tokens; keep them short and alphanumeric. */
const token = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_');

/**
 * Starts 'total' and becomes the ambient timer:
 *   const t = serverTiming();
 *   const ctx = await t.time('ctx', getWorkspaceContext({ id }));
 *   return t.json(body); // or res.headers.set('Server-Timing', t.header())
 */
export function serverTiming(): ServerTiming {
  const started = performance.now();
  const metrics = new Map<string, Metric>();

  const add = (name: string, ms: number) => {
    const m = metrics.get(name) ?? { dur: 0, count: 0 };
    m.dur += ms;
    m.count += 1;
    metrics.set(name, m);
  };

  const header = () => {
    const parts = [...metrics].map(([name, m]) =>
      `${token(name)};dur=${m.dur.toFixed(1)}${m.count > 1 ? `;desc="${m.count}x"` : ''}`,
    );
    parts.push(`total;dur=${(performance.now() - started).toFixed(1)}`);
    return parts.join(', ');
  };

  const t: ServerTiming = {
    async time(name, task) {
      const s = performance.now();
      try {
        return await (typeof task === 'function' ? task() : task);
      } finally {
        add(name, performance.now() - s);
      }
    },
    add,
    header,
    json(body, init) {
      const res = NextResponse.json(body, init);
      res.headers.set('Server-Timing', header());
      return res;
    },
  };

  // Ambient for the rest of this request's async chain, so deep helpers (queryPipe) can report.
  try { ambient.enterWith(t); } catch { /* no async context support: explicit time() still works */ }
  return t;
}

/** Report a duration to the current request's timer, if any. Used by queryPipe. */
export function recordTiming(name: string, ms: number): void {
  ambient.getStore()?.add(name, ms);
}
