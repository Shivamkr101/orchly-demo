/**
 * A read whose answer is bigger than one reply keeps the whole answer. Dropping rows past the cap left
 * a third to a half of analytics calls answering from a slice, so the rows are saved as a result
 * (lib/results) and the reply carries `saved.result_id`, column roles and how to use get_results. The
 * shown rows stay as the tool chose them; if saving cannot happen, the shaped answer still says partial.
 */
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { getOrgIdFromWorkspace } from '@/lib/services/ai-usage-logger';
import { ALL_ROWS } from '@/lib/insight/shape';
import { TOOL_MAX_ROWS } from './budget';
import { savedResultsAvailable } from '@/lib/results/availability';
import { principalOf } from '../tools/from-op';
import type { AgentTool, ToolContext, ToolResult } from '../types';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

type Row = Record<string, unknown>;

/** The rows a read produced beyond what it shows, or null when it shows them all. */
function wholeRows(data: Row): Row[] | null {
  const all = (data as Record<symbol, unknown>)[ALL_ROWS] as Row[] | undefined;
  if (all?.length) return all;
  return Array.isArray(data.rows) && data.rows.length > TOOL_MAX_ROWS ? (data.rows as Row[]) : null;
}

export async function keepWholeAnswer(t: AgentTool, ctx: ToolContext, input: unknown, raw: ToolResult): Promise<ToolResult> {
  if (t.kind !== 'read' || !raw?.ok || !raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) return raw;
  const principal = principalOf(ctx);
  if (!principal) return raw;
  const data = raw.data as Row;
  const args = (input && typeof input === 'object' ? input : {}) as Row;
  // An answer with several views (query_metrics) keeps each view's rows on its own.
  const views = data.views && typeof data.views === 'object' && !Array.isArray(data.views) ? (data.views as Record<string, Row>) : null;
  if (views) {
    const kept = await Promise.all(Object.entries(views).map(async ([name, view]) => [name, await keepEnvelope(t, ctx, principal, { ...args, view: name }, view)] as const));
    return { ...raw, data: { ...data, views: Object.fromEntries(kept) } };
  }
  return { ...raw, data: await keepEnvelope(t, ctx, principal, args, data) };
}

async function keepEnvelope(t: AgentTool, ctx: ToolContext, principal: string, args: Row, data: Row): Promise<Row> {
  const rows = data && typeof data === 'object' ? wholeRows(data) : null;
  if (!rows) return data;
  if (!savedResultsAvailable) {
    const note = `Showing ${TOOL_MAX_ROWS} of ${rows.length} rows; this install keeps no saved results, so ask with a filter or a smaller window for the rest.`;
    return { ...data, ...(data.rows === rows ? { rows: rows.slice(0, TOOL_MAX_ROWS) } : {}), note: [data.note, note].filter(Boolean).join(' ') };
  }
  try {
    const { saveAnswerRows, savedRef } = await import('@/lib/results/answer');
    const organizationId = await getOrgIdFromWorkspace(getSupabaseAdmin(), ctx.workspaceId);
    const { meta, reused } = await saveAnswerRows(
      { workspaceId: ctx.workspaceId, organizationId, principal },
      {
        source: t.key,
        args,
        rows,
        summary: (data.summary as Row | undefined) ?? null,
        notes: typeof data.note === 'string' ? [data.note] : [],
      },
    );
    const { truncated, ...rest } = data as Row & { truncated?: { total?: number } };
    // A plain list (list_records) shows the first rows; the rest are in the saved copy.
    if (rest.rows === rows) rest.rows = rows.slice(0, TOOL_MAX_ROWS);
    const total = Number(truncated?.total ?? 0);
    // The read itself may have stopped short (a top-N query): say so, so the saved copy is not taken for everything.
    const partial = total > rows.length
      ? { truncated: { saved_rows: rows.length, total, note: `The saved result holds the ${rows.length} rows read, of ${total}. Ask with a higher limit or a filter for the rest.` } }
      : {};
    return { ...rest, ...partial, saved: savedRef(meta, reused) };
  } catch (e) {
    log.warn(`${t.key}: answer not saved`, { error: errorMessage(e) });
    return data;
  }
}
