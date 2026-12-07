// Calls a deployment's MCP server as a real person and checks the shared tools answer: metrics,
// saved results, records with cursors, inspect, search, get_context and a change.
// Deletes the results it saved.
//
//   node --env-file=.env.local scripts/mcp-smoke.mjs <base url> <email> <workspace id>
import { createClient } from '@supabase/supabase-js';

const [base, email, WS] = process.argv.slice(2);
if (!base || !email || !WS) throw new Error('usage: mcp-smoke.mjs <base url> <email> <workspace id>');
const env = process.env;
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, flowType: 'implicit' } });
const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: sess } = await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'email' });
const token = sess.session.access_token;
const started = new Date().toISOString();

let id = 0;
let failed = 0;
async function rpc(method, params) {
  const t = Date.now();
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const text = await res.text();
  const json = text.startsWith('{') ? JSON.parse(text) : JSON.parse(text.split('\n').find((l) => l.startsWith('data:'))?.slice(5) ?? '{}');
  console.log(`${method} ${params?.name ?? ''} ${params?.arguments?.request ? JSON.stringify(params.arguments.request).slice(0, 70) : ''} -> HTTP ${res.status} in ${Date.now() - t} ms`);
  return json;
}
const call = async (name, request) => {
  const r = await rpc('tools/call', { name, arguments: { workspace_id: WS, request } });
  const parts = r.result?.content ?? [];
  let body = {};
  try { body = JSON.parse(parts.at(-1)?.text ?? '{}'); } catch { body = { text: parts.at(-1)?.text }; }
  return { isError: !!r.result?.isError, note: parts.length > 1 ? parts[0].text : null, body };
};
const check = (cond, what) => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${what}`);
  if (!cond) failed++;
};

await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-smoke', version: '1' } });
const list = await rpc('tools/list', {});
const names = (list.result?.tools ?? []).map((t) => t.name);
console.log('tools:', names.join(', '));
check(['query_metrics', 'get_results', 'list_records', 'inspect', 'search', 'manage_tracking', 'manage_content', 'manage_agents', 'seo_research', 'get_context'].every((n) => names.includes(n)), 'the shared tools are listed');

const ctxw = await call('get_context', { view: 'workspace' });
check(!ctxw.isError && ctxw.body.workspace?.id === WS, 'get_context describes the workspace');
const ctxb = await call('get_context', { view: 'brand' });
check(!ctxb.isError && (ctxb.body.brand_brain ?? '').startsWith('## Brand Brain'), `get_context returns the Brand Brain block whole (${(ctxb.body.brand_brain ?? '').length} chars)`);

const m = await call('query_metrics', { source: 'ai_visibility', views: ['overview', 'platforms'] });
check(!m.isError && m.body.views?.overview && m.body.views?.platforms, 'query_metrics answers two views in one call');

const to = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
const from = new Date(Date.now() - 366 * 864e5).toISOString().slice(0, 10);
const pages = await call('query_metrics', { source: 'search_console', views: ['pages'], date_from: from, date_to: to, limit: 1000 });
check(!pages.isError && pages.body.saved, 'a big read is saved for get_results');
if (pages.body.saved) {
  const q = await call('get_results', { view: 'query', sql: `SELECT COUNT(*) AS pages, SUM(clicks) AS clicks FROM ${pages.body.saved.result_id}` });
  check(!q.isError && q.body.rows?.[0]?.pages > 0, `SQL over the saved ${pages.body.saved.row_count} rows`);
}

const docs = await call('list_records', { kind: 'documents', limit: 2 });
check(!docs.isError && docs.body.rows?.length, 'list_records lists documents');
if (docs.body.next_cursor) {
  const p2 = await call('list_records', { kind: 'documents', limit: 2, cursor: docs.body.next_cursor });
  check(!p2.isError && !(p2.body.rows ?? []).some((r) => docs.body.rows.some((x) => x.id === r.id)), 'the next page repeats nothing');
}
if (docs.body.rows?.[0]) {
  const doc = await call('inspect', { kind: 'document', id: docs.body.rows[0].id });
  check(!doc.isError && Array.isArray(doc.body.outline), 'inspect reads a document by section');
}

const shop = await call('query_metrics', { source: 'shopping', views: ['overview'] });
check(!shop.isError || /plan does not include/.test(JSON.stringify(shop.body)), 'query_metrics answers AI shopping (or says the plan lacks it)');
const prompts = await call('list_records', { kind: 'prompts', limit: 3 });
check(!prompts.isError && prompts.body.rows?.length && prompts.body.settings, 'list_records lists prompts with their settings');

const topic = `mcp smoke ${Date.now().toString(36)}`;
const made = await call('manage_tracking', { action: 'create_topic', name: topic });
check(!made.isError && made.body.topic?.name === topic, 'manage_tracking creates a topic');
const gone = await call('manage_tracking', { action: 'delete_topics', topics: [topic] });
check(!gone.isError && (gone.body.deleted ?? []).includes(topic), 'manage_tracking deletes it');

const site = await call('search', { kind: 'site', query: 'AI search visibility' });
check(!site.isError && Array.isArray(site.body.rows), `search finds site pages (${site.body.rows?.length ?? 0})`);
const url = await call('inspect', { kind: 'url', url: `${base}/robots.txt` });
check(!url.isError && url.body.status, 'inspect fetches a URL live');

const { data } = await admin.from('agent_results').select('id').eq('workspace_id', WS).like('principal', 'user:%').gte('created_at', started);
const ids = (data ?? []).map((r) => r.id);
const { data: files } = await admin.storage.from('agent-results').list(WS, { limit: 1000 });
const keys = (files ?? []).filter((f) => ids.some((x) => f.name.startsWith(x))).map((f) => `${WS}/${f.name}`);
if (keys.length) await admin.storage.from('agent-results').remove(keys);
if (ids.length) await admin.from('agent_results').delete().in('id', ids);
console.log(`cleaned ${ids.length} results; ${failed ? `${failed} FAILED` : 'all passed'}`);
process.exitCode = failed ? 1 : 0;
