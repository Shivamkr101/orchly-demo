/**
 * Smoke test for list_records and inspect, against real data: every kind pages by cursor without
 * repeating a row, refuses a cursor sent with other filters, and inspects the first row it listed;
 * search finds by meaning, and live fetches come marked as third-party text.
 * Deletes the results it saved.
 *
 *   npx tsx --env-file=.env.local scripts/records-smoke.ts <workspace_id>
 */
import { executeAgentTool } from '../src/lib/agent-platform/tools/define';
import { agentToolOf } from '../src/lib/toolset/agent';
import { inspect, listRecords, search } from '../src/lib/toolset/tools';
import { getSupabaseAdmin } from '../src/lib/supabase/lazy-admin';
import { RESULTS_BUCKET } from '../src/lib/results/store';
import type { SupabaseClient } from '@supabase/supabase-js';

const workspaceId = process.argv[2];
if (!workspaceId) throw new Error('usage: records-smoke.ts <workspace_id>');
const principal = `smoke:${Date.now().toString(36)}`;
const ctx = { workspaceId, principal };
const LIST = agentToolOf(listRecords)!;
const INSPECT = agentToolOf(inspect)!;
const SEARCH = agentToolOf(search)!;

type Row = Record<string, any>;
const call = async (name: 'list' | 'inspect' | 'search', request: Row) => {
  const started = Date.now();
  const res = await executeAgentTool(name === 'list' ? LIST : name === 'search' ? SEARCH : INSPECT, ctx, { request });
  console.log(`${name} ${JSON.stringify(request).slice(0, 110)} -> ok=${res.ok} in ${Date.now() - started} ms, ${JSON.stringify(res).length} chars`);
  if (!res.ok) console.log('  ', res.error);
  return res as { ok: boolean; data?: Row; error?: string };
};

const check = (cond: unknown, what: string) => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${what}`);
  if (!cond) process.exitCode = 1;
};

/** Each kind, the field that identifies a row, and how to inspect that row. */
const KINDS: Array<{ kind: string; idOf: (r: Row) => string; inspect?: (id: string) => Row; filter?: Row }> = [
  { kind: 'documents', idOf: (r) => r.id, inspect: (id) => ({ kind: 'document', id }) },
  { kind: 'board', idOf: (r) => r.id, filter: { status: 'backlog' } },
  { kind: 'ideas_runs', idOf: (r) => r.id, inspect: (id) => ({ kind: 'ideas_run', id }) },
  { kind: 'runs', idOf: (r) => r.id, inspect: (id) => ({ kind: 'run', id }) },
  { kind: 'pages', idOf: (r) => r.path, inspect: (path) => ({ kind: 'page', url: path }) },
  { kind: 'sitemap', idOf: (r) => r.url },
  { kind: 'issues', idOf: (r) => r.issue_id, inspect: (id) => ({ kind: 'issue', id }) },
  { kind: 'answers', idOf: (r) => r.execution_id, inspect: (id) => ({ kind: 'answer', id }) },
  { kind: 'brain_files', idOf: (r) => r.id, inspect: (id) => ({ kind: 'brain_file', id }) },
  { kind: 'prompts', idOf: (r) => r.id },
  { kind: 'topics', idOf: (r) => r.id },
  { kind: 'tags', idOf: (r) => r.id },
  { kind: 'competitors', idOf: (r) => r.id },
  { kind: 'competitor_suggestions', idOf: (r) => r.name ?? r.brand },
  { kind: 'reddit_keywords', idOf: (r) => r.keyword },
  { kind: 'products', idOf: (r) => r.product_id, inspect: (id) => ({ kind: 'product', id }) },
  { kind: 'agents', idOf: (r) => r.id ?? r.slug },
  { kind: 'schedules', idOf: (r) => r.id },
  { kind: 'skills', idOf: (r) => r.slug ?? r.id },
  { kind: 'grids', idOf: (r) => r.id, inspect: (id) => ({ kind: 'grid', grid: id }) },
];

async function main() {
  for (const k of KINDS) {
    const first = await call('list', { kind: k.kind, limit: 3, ...k.filter });
    const rows = (first.data?.rows ?? []) as Row[];
    check(first.ok, `${k.kind}: lists (${rows.length} rows${first.data?.next_cursor ? ', more' : ''})`);
    if (!first.ok || !rows.length) continue;
    if (first.data?.next_cursor) {
      const second = await call('list', { kind: k.kind, limit: 3, ...k.filter, cursor: first.data.next_cursor });
      const seen = new Set(rows.map(k.idOf));
      const next = (second.data?.rows ?? []) as Row[];
      check(second.ok && next.length && next.every((r) => !seen.has(k.idOf(r))), `${k.kind}: the next page starts after the first, no row repeated`);
    }
    if (k.inspect) {
      const one = await call('inspect', k.inspect(k.idOf(rows[0])));
      check(one.ok, `${k.kind}: inspects the first row`);
    }
  }

  const docs = await call('list', { kind: 'documents', limit: 1 });
  const wrong = docs.data?.next_cursor && (await call('list', { kind: 'documents', limit: 1, status: 'published', cursor: docs.data.next_cursor }));
  if (wrong) check(!wrong.ok && /different request/.test(String(wrong.error)), 'a cursor sent with other filters is refused');

  const big = await call('list', { kind: 'pages', limit: 1000 });
  const saved = big.data?.saved as { result_id?: string; row_count?: number } | undefined;
  check(!big.data?.next_cursor ? true : saved?.result_id, `1,000 pages: shown ${big.data?.rows?.length}, saved ${saved?.row_count ?? 0}`);

  const missing = await call('inspect', { kind: 'document', id: '00000000-0000-0000-0000-000000000000' });
  check(!missing.ok && (missing as Row).code === 'not_found', 'an unknown id is not_found, with what to do');

  const site = await call('search', { kind: 'site', query: 'AI search visibility' });
  check(site.ok && (site.data?.rows?.length ?? 0) > 0 && (site as Row).content_origin, `search site finds pages (${site.data?.rows?.length}), marked third-party`);
  const brain = await call('search', { kind: 'brand_brain', query: 'pricing plans' });
  check(brain.ok && Array.isArray(brain.data?.rows) && !(brain as Row).content_origin, `search brand_brain answers (${brain.data?.rows?.length} matches), not marked third-party`);
  const url = await call('inspect', { kind: 'url', url: 'https://orchly.ai/robots.txt' });
  check(url.ok && (url as Row).content_origin, 'inspect url fetches live, marked third-party');
  const firstDoc = (docs.data?.rows ?? [])[0] as Row | undefined;
  if (firstDoc) {
    const doc = await call('inspect', { kind: 'document', id: firstDoc.id });
    check(doc.ok && !(doc as Row).content_origin, 'our own records are not marked third-party');
  }

  // Every smoke run's results, this one's and any an interrupted run left behind.
  // Untyped: agent_results is newer than the generated database types.
  const admin: SupabaseClient = getSupabaseAdmin();
  const { data } = await admin.from('agent_results').select('id').eq('workspace_id', workspaceId).like('principal', 'smoke:%');
  const ids = (data ?? []).map((r: { id: string }) => r.id);
  const { data: files } = await admin.storage.from(RESULTS_BUCKET).list(workspaceId, { limit: 1000 });
  const keys = (files ?? []).filter((f) => ids.some((id) => f.name.startsWith(id))).map((f) => `${workspaceId}/${f.name}`);
  if (keys.length) await admin.storage.from(RESULTS_BUCKET).remove(keys);
  if (ids.length) await admin.from('agent_results').delete().in('id', ids);
  console.log(`cleaned ${ids.length} results, ${keys.length} files`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
