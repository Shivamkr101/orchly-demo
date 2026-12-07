/**
 * Smoke test for saved results, against real data: a read too big for one reply saves its rows,
 * then get_results queries, reads and exports them. Deletes everything it made.
 *
 *   npx tsx --env-file=.env.local scripts/results-smoke.ts <workspace_id>
 */
import { executeAgentTool } from '../src/lib/agent-platform/tools/define';
import { agentToolOf } from '../src/lib/toolset/agent';
import { getResults, queryMetrics } from '../src/lib/toolset/tools';
import type { AgentTool } from '../src/lib/agent-platform/types';
import { getSupabaseAdmin } from '../src/lib/supabase/lazy-admin';
import { RESULTS_BUCKET } from '../src/lib/results/store';
import type { SupabaseClient } from '@supabase/supabase-js';

const workspaceId = process.argv[2];
if (!workspaceId) throw new Error('usage: results-smoke.ts <workspace_id>');
const principal = `smoke:${Date.now().toString(36)}`;
const ctx = { workspaceId, principal };

const TOOLS: Record<string, AgentTool> = { query_metrics: agentToolOf(queryMetrics)!, get_results: agentToolOf(getResults)! };

const call = async (key: string, input: unknown) => {
  const t = TOOLS[key];
  if (!t) throw new Error(`no tool ${key}`);
  const started = Date.now();
  const res = await executeAgentTool(t, ctx, input);
  console.log(`${key} ${JSON.stringify(input).slice(0, 120)} -> ok=${res.ok} in ${Date.now() - started} ms, ${JSON.stringify(res).length} chars`);
  if (!res.ok) console.log('  ', res.error);
  return res;
};

const check = (cond: unknown, what: string) => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${what}`);
  if (!cond) process.exitCode = 1;
};

async function main() {
  const to = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const from = new Date(Date.now() - 366 * 86_400_000).toISOString().slice(0, 10);

  const series = await call('query_metrics', { request: { source: 'search_console', views: ['timeseries'], date_from: from, date_to: to } });
  const saved = (series.data as { saved?: { result_id: string; row_count: number } })?.saved;
  check(saved?.result_id, `a 365-day trend saves its daily rows (${saved?.row_count} rows), shows ${(series.data as { rows?: unknown[] }).rows?.length} weeks`);

  const pages = await call('query_metrics', { request: { source: 'search_console', views: ['pages'], date_from: from, date_to: to, limit: 1000 } });
  const pagesSaved = (pages.data as { saved?: { result_id: string; row_count: number } })?.saved;
  check(pagesSaved?.result_id, `1,000 pages save as a result (${pagesSaved?.row_count} rows)`);
  const many = await call('query_metrics', { request: { source: 'ai_visibility', views: ['overview', 'platforms', 'topics', 'changes'] } });
  const views = (many.data as { views?: Record<string, { error?: string; summary?: unknown }> })?.views ?? {};
  check(Object.keys(views).length === 4 && Object.values(views).every((v) => !v.error && v.summary), 'four AI visibility views come back from one call, each with its totals');

  if (!saved || !pagesSaved) return;

  const q = await call('get_results', { request: { view: 'query', sql: `SELECT strftime(bucket, '%Y-%m') AS month, SUM(clicks) AS clicks, SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position FROM ${saved.result_id} GROUP BY 1 ORDER BY 1` } });
  check(q.ok && ((q.data as { rows?: unknown[] }).rows?.length ?? 0) >= 12, 'SQL groups the saved days by month, with a weighted position');

  const refused = await call('get_results', { request: { view: 'query', sql: `SELECT AVG(position) FROM ${pagesSaved.result_id}` } });
  check(!refused.ok && /ratio/.test(String(refused.error)), 'averaging position is refused with the right formula');

  const read = await call('get_results', { request: { view: 'read', id: pagesSaved.result_id, order_by: 'clicks', desc: true, limit: 5, columns: ['page', 'clicks', 'clicks_change'] } });
  check(read.ok && (read.data as { rows?: unknown[] }).rows?.length === 5, 'a sorted page of 5 rows reads back');

  const exp = await call('get_results', { request: { view: 'export', id: pagesSaved.result_id, format: 'csv' } });
  const url = (exp.data as { url?: string })?.url;
  const csv = url ? await (await fetch(url)).text() : '';
  check(csv.split('\n').length > pagesSaved.row_count, `the CSV link downloads without signing in (${csv.length} bytes)`);

  const other = await executeAgentTool(TOOLS.get_results, { workspaceId, principal: `${principal}-other` }, { request: { view: 'read', id: pagesSaved.result_id } });
  check(!other.ok, 'another principal cannot read it');

  const list = await call('get_results', { request: { view: 'list' } });
  check(((list.data as { results?: unknown[] })?.results?.length ?? 0) >= 3, 'list shows the results made');
}

async function cleanup() {
  const db = getSupabaseAdmin() as unknown as SupabaseClient;
  const { data } = await db.from('agent_results').select('id').eq('workspace_id', workspaceId).like('principal', `${principal}%`);
  const ids = (data ?? []).map((r: { id: string }) => r.id);
  const { data: files } = await db.storage.from(RESULTS_BUCKET).list(workspaceId, { limit: 1000 });
  const keys = (files ?? []).filter((f) => ids.some((id) => f.name.startsWith(id))).map((f) => `${workspaceId}/${f.name}`);
  if (keys.length) await db.storage.from(RESULTS_BUCKET).remove(keys);
  if (ids.length) await db.from('agent_results').delete().in('id', ids);
  console.log(`cleaned up ${ids.length} results, ${keys.length} files`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(cleanup);
