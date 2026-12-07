/**
 * Runs each side effect once when the step around it is retried. A turn is one Inngest step whose
 * tools execute before it records and returns, so a throw or a dead invocation re-runs publishes and
 * posts. The key is run + turn + tool + arguments, since a replay gets new tool-call ids. Only ACT
 * tools in background runs: chat has no automatic retry, and reads are free to repeat.
 */
import { createHash } from 'crypto';
import type { ToolResult } from '../types';
import { type Db, toJson } from '@/lib/supabase/db';

/**
 * How long a 'running' row blocks a retry.
 *
 * A row stuck in 'running' means an attempt started the tool and never recorded a result: the
 * process died mid-call. We genuinely cannot know whether the side effect landed. Two bad options,
 * and this picks the less bad one by time: while the original attempt could plausibly still be in
 * flight, refuse to run a second copy (a duplicate publish is worse than a failed turn). Once it is
 * older than any tool could still be running, assume the attempt is dead and allow one more try,
 * because a run permanently wedged on a tool that never completed is also a failure.
 *
 * Sized above MODEL_TIMEOUT.stepMs so a slow-but-live tool is never treated as dead.
 */
const IN_FLIGHT_GRACE_MS = 15 * 60_000;

/** Stable key for "the same intent in the same place in the same run". */
export function idempotencyKey(scope: string, tool: string, input: unknown): string {
  const hash = createHash('sha256')
    .update(stableStringify(input))
    .digest('hex')
    .slice(0, 32);
  return `${scope}:${tool}:${hash}`;
}

/**
 * Key ordering must not depend on how the model happened to emit the object, so keys are sorted.
 * Two identical calls whose JSON differs only in key order are the same side effect.
 */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const entries = Object.entries(v as Record<string, unknown>)
    .filter(([, val]) => val !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, val]) => `${JSON.stringify(k)}:${stableStringify(val)}`).join(',')}}`;
}

export interface DedupeParams {
  db: Db;
  scope: string;
  tool: string;
  workspaceId: string;
  runId?: string | null;
  input: unknown;
}

/**
 * Execute `fn` at most once for this (scope, tool, input).
 *
 * Returns the stored result on a replay. Never fails the tool because of its own bookkeeping: if
 * the ledger is unreachable the tool simply runs. Losing deduplication is recoverable; refusing to work because an audit table is down
 * is not.
 */
export async function runOnce(
  params: DedupeParams,
  fn: () => Promise<ToolResult>,
): Promise<ToolResult> {
  const { db, scope, tool, workspaceId, runId, input } = params;
  const key = idempotencyKey(scope, tool, input);

  let claimed = false;
  try {
    const { error } = await db.from('agent_tool_calls').insert({
      idempotency_key: key,
      workspace_id: workspaceId,
      run_id: runId ?? null,
      tool,
      state: 'running',
    });
    claimed = !error;

    if (!claimed) {
      const { data } = await db
        .from('agent_tool_calls')
        .select('state, result, created_at')
        .eq('idempotency_key', key)
        .maybeSingle();
      const row = data as { state: string; result: ToolResult | null; created_at: string } | null;

      if (row?.state === 'done' && row.result) return row.result;

      if (row?.state === 'running') {
        const age = Date.now() - new Date(row.created_at).getTime();
        if (age < IN_FLIGHT_GRACE_MS) {
          return {
            ok: false,
            error:
              `This exact ${tool} call is already running from an earlier attempt of this turn. ` +
              'It was not repeated, to avoid doing the same thing twice. Continue with the rest of the work, ' +
              'or tell the user this step needs checking.',
          };
        }
        // Older than any live call: the previous attempt died. Take it over.
        await db
          .from('agent_tool_calls')
          .update({ created_at: new Date().toISOString() })
          .eq('idempotency_key', key);
        claimed = true;
      }

      // No row and no insert means the ledger is misbehaving; fall through and just run the tool.
      if (!row) claimed = true;
    }
  } catch {
    // Ledger unavailable. Run the tool rather than blocking real work.
    return fn();
  }

  const result = await fn();

  /*
   * Only SUCCESS is recorded as done.
   *
   * A failed publish should be retryable: caching the failure would turn one transient CMS 500 into
   * a permanently poisoned key that can never succeed for the rest of the run. The row is deleted
   * instead, so the next attempt starts clean.
   */
  try {
    if (result.ok) {
      await db
        .from('agent_tool_calls')
        .update({ state: 'done', result: toJson(result), completed_at: new Date().toISOString() })
        .eq('idempotency_key', key);
    } else if (claimed) {
      await db.from('agent_tool_calls').delete().eq('idempotency_key', key);
    }
  } catch {
    // Bookkeeping must never change what the tool returned.
  }

  return result;
}
