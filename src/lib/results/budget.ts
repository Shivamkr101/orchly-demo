import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { OpError } from '@/lib/ops/types';
import type { ResultColumn, ResultMeta, ResultOwner } from './types';

/*
 * Two controls on saving answers (reads that read Tinybird or Postgres and keep the rows):
 *
 *   REUSE   the same owner asking the same thing within 5 minutes gets the result it already has,
 *           with no new read. Agents repeat calls inside one turn; the data has not moved.
 *   BUDGET  a workspace may save SAVES_PER_DAY answers and ROWS_PER_DAY rows per UTC day. Past it,
 *           saving is refused with the reset time; SQL over existing results stays free.
 */

const REUSE_MS = 5 * 60_000;
const SAVES_PER_DAY = 500;
const ROWS_PER_DAY = 20_000_000;

const db = () => getSupabaseAdmin();

/** Arguments in a stable order, so the same question asked twice compares equal. */
function argsKey(args: Record<string, unknown>): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])]));
    return v;
  };
  return JSON.stringify(norm(args));
}

export async function recentResult(owner: ResultOwner, source: string, args: Record<string, unknown>): Promise<ResultMeta | null> {
  const { data, error } = await db().from('agent_results').select('*')
    .eq('principal', owner.principal).eq('workspace_id', owner.workspaceId).eq('source', source)
    .gt('created_at', new Date(Date.now() - REUSE_MS).toISOString())
    .order('created_at', { ascending: false }).limit(20);
  if (error || !data) return null;
  const want = argsKey(args);
  const hit = (data as Array<Record<string, unknown>>).find((r) => argsKey((r.source_args as Record<string, unknown>) ?? {}) === want);
  if (!hit) return null;
  return {
    id: String(hit.id), workspaceId: String(hit.workspace_id), organizationId: (hit.organization_id as string) ?? null,
    principal: String(hit.principal), source: String(hit.source), sourceArgs: (hit.source_args as Record<string, unknown>) ?? {},
    parentIds: (hit.parent_ids as string[]) ?? [], columns: (hit.columns as ResultColumn[]) ?? [], rowCount: Number(hit.row_count ?? 0),
    bytes: Number(hit.bytes ?? 0), storageKey: String(hit.storage_key), summary: (hit.summary as Record<string, unknown>) ?? null,
    notes: (hit.notes as string[]) ?? [], createdAt: String(hit.created_at), expiresAt: String(hit.expires_at),
  };
}

export async function checkResultBudget(owner: ResultOwner): Promise<void> {
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { data, error } = await db().from('agent_results').select('row_count')
    .eq('workspace_id', owner.workspaceId).neq('source', 'get_results.query')
    .gte('created_at', midnight.toISOString()).limit(SAVES_PER_DAY + 1);
  if (error || !data) return; // fail open: rate limits still bound the load
  const rows = (data as Array<{ row_count: number }>).reduce((a, r) => a + Number(r.row_count ?? 0), 0);
  if (data.length >= SAVES_PER_DAY || rows >= ROWS_PER_DAY) {
    const reset = new Date(midnight.getTime() + 86_400_000).toISOString().slice(0, 16).replace('T', ' ');
    throw new OpError('quota_exceeded', `This workspace has saved today's allowance of large answers (${SAVES_PER_DAY} answers or ${ROWS_PER_DAY.toLocaleString('en-US')} rows a day).`,
      undefined, `Existing results stay readable; new ones reset at ${reset} UTC. Ask for a smaller answer meanwhile.`);
  }
}
