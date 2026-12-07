/**
 * What the agent has already fetched this turn, so a display tool can point at it instead of the model
 * retyping rows: inline data made a markdown table the cheaper path (3 of 95 analytics answers drew a
 * chart) and every copied number is a chance for error. Scope is one turn on purpose: the results are
 * in memory there, and a reference to an earlier turn is a clean miss with an actionable message.
 */
import type { ToolResult } from '../types';

/** How many results to keep per tool. The model refers to "the last one" in practice. */
const KEEP_PER_TOOL = 3;

export class TurnResults {
  private byTool = new Map<string, unknown[]>();

  /** Record a successful read result. Failures are not stored: there is nothing to draw. */
  record(tool: string, result: ToolResult): void {
    if (!result?.ok || result.data == null) return;
    const list = this.byTool.get(tool) ?? [];
    list.push(result.data);
    if (list.length > KEEP_PER_TOOL) list.shift();
    this.byTool.set(tool, list);
  }

  /** The most recent result from `tool`, if this turn has one. */
  latest(tool: string): unknown | undefined {
    const list = this.byTool.get(tool);
    return list?.length ? list[list.length - 1] : undefined;
  }

  /**
   * Every kept result from `tool`, newest first. Two calls to the same tool in one step (a model
   * fetching `changes` and `timeseries` in parallel) finish in either order, so "the latest" is
   * not necessarily the one a chart means; the chart picks the newest that has its fields.
   */
  all(tool: string): unknown[] {
    return [...(this.byTool.get(tool) ?? [])].reverse();
  }

  /** Tool names with a usable result, for a "you can chart these" error message. */
  available(): string[] {
    return [...this.byTool.keys()];
  }
}

/**
 * Dig rows out of a tool result.
 *
 * Read tools return the insight envelope (`{ summary, movers, rows, truncated }`), but older ones
 * return a bare array or `{ rows }` under various keys, and a caller may want a nested branch such
 * as `movers.gained`. One resolver, so a display tool never grows per-tool special cases.
 */
export function pickRows(payload: unknown, path?: string): Record<string, unknown>[] | null {
  if (payload == null) return null;

  if (path) {
    const found = walk(payload, path);
    return asRows(found);
  }

  // No path: try the envelope's own shape, then the common fallbacks, then the value itself.
  const direct = asRows(payload);
  if (direct) return direct;

  for (const key of ['rows', 'data', 'items', 'results']) {
    const candidate = asRows((payload as Record<string, unknown>)?.[key]);
    if (candidate) return candidate;
  }

  // Some tools nest their payload one level under `data`.
  const inner = (payload as Record<string, unknown>)?.data;
  if (inner && typeof inner === 'object') {
    for (const key of ['rows', 'items', 'results']) {
      const candidate = asRows((inner as Record<string, unknown>)?.[key]);
      if (candidate) return candidate;
    }
  }
  return null;
}

/**
 * The first list of objects anywhere in a result (breadth first, three levels deep) whose rows carry
 * every one of `fields`. For results that do not keep their rows at a standard key: Site Health
 * nests them per category, AI visibility per metric. Without it a chart of such a result failed and
 * the model retyped the rows by hand.
 */
export function findRowsWith(payload: unknown, fields: string[]): Record<string, unknown>[] | null {
  const queue: { v: unknown; depth: number }[] = [{ v: payload, depth: 0 }];
  while (queue.length) {
    const { v, depth } = queue.shift()!;
    if (Array.isArray(v)) {
      const rows = asRows(v);
      if (rows?.length && fields.every((f) => rows.slice(0, 20).some((r) => f in r))) return rows;
      continue;
    }
    if (v && typeof v === 'object' && depth < 3) {
      for (const child of Object.values(v as Record<string, unknown>)) queue.push({ v: child, depth: depth + 1 });
    }
  }
  return null;
}

function walk(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc == null || typeof acc !== 'object') return undefined;
    return (acc as Record<string, unknown>)[key];
  }, value);
}

function asRows(v: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.every((r) => r && typeof r === 'object' && !Array.isArray(r)) ? (v as Record<string, unknown>[]) : null;
}
