// Checks the pipe renderer against Tinybird, endpoint by endpoint (not run in CI: it reads live data).
//   npx tsx --env-file=.env.local scripts/analytics/verify-pipes.ts --workspace <uuid> [--only a,b] [--out report.json]
// For every endpoint it builds parameter sets from one workspace's real data (date windows, each
// optional filter alone, every value a template compares a parameter with, all filters at once,
// awkward strings, a missing required parameter), then calls the endpoint API with
// TINYBIRD_READ_TOKEN and runs renderPipe()'s SQL through /v0/sql with TINYBIRD_DELETE_TOKEN, the
// one token allowed to run /v0/sql. Only SELECTs are ever sent with it. Rows are compared as
// multisets with a float tolerance; a mismatch is retried once and checked against a second
// endpoint call, so a non-deterministic endpoint (LIMIT over ties) is reported as such.

import { writeFileSync } from 'node:fs';
import { PipeParamError } from '../../src/lib/analytics/errors';
import { toWireParams, type PipeParams } from '../../src/lib/analytics/params';
import { PIPES } from '../../src/lib/analytics/pipes.generated';
import type { PipeDefinition } from '../../src/lib/analytics/pipe-types';
import { nodeTemplate } from '../../src/lib/analytics/pipe-source';
import { renderPipe } from '../../src/lib/analytics/render';
import { parseTemplate, walkExprs, type PyValue } from '../../src/lib/analytics/template';
import { sqlStr, sqlUuid } from '../../src/lib/tinybird/sql';

const HOST = process.env.TINYBIRD_HOST ?? '';
const READ = process.env.TINYBIRD_READ_TOKEN;
const SQL_TOKEN = process.env.TINYBIRD_DELETE_TOKEN;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

type Result = { ok: true; rows: Record<string, unknown>[] } | { ok: false; status: number; error: string };

async function post(url: string, body: URLSearchParams, token: string): Promise<Result> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    if (!res.ok) return { ok: false, status: res.status, error: text.slice(0, 500) };
    return { ok: true, rows: (JSON.parse(text) as { data?: Record<string, unknown>[] }).data ?? [] };
  }
}

function callEndpoint(name: string, params: PipeParams): Promise<Result> {
  return post(`${HOST}/v0/pipes/${name}.json`, new URLSearchParams(toWireParams(params)), READ!);
}

/** /v0/sql, SELECT only: the token can delete rows, so nothing else is ever sent with it. */
function runSelect(sql: string): Promise<Result> {
  if (!/^(?:\s+|--[^\n]*\n|\/\*[\s\S]*?\*\/)*\(?\s*(WITH|SELECT)\b/i.test(sql)) throw new Error(`refusing to send a non-SELECT to /v0/sql: ${sql.slice(0, 80)}`);
  return post(`${HOST}/v0/sql`, new URLSearchParams({ q: `${sql}\nFORMAT JSON` }), SQL_TOKEN!);
}

async function one(sql: string): Promise<Record<string, unknown>> {
  const r = await runSelect(sql);
  if (!r.ok) throw new Error(`discovery query failed: ${r.error}`);
  return r.rows[0] ?? {};
}

// ── Values from the workspace's own data ─────────────────────────────────────

type Values = Record<string, string | undefined>;

async function discover(ws: string): Promise<Values> {
  const W = `workspace_id = ${sqlUuid(ws)}`;
  const top = (col: string, table: string, where = '', n = 1) =>
    `(SELECT arrayStringConcat(groupArray(${n})(v), ',') FROM (SELECT toString(${col}) AS v, count() c FROM ${table} WHERE ${W} ${where} GROUP BY v HAVING v != '' ORDER BY c DESC, v))`;
  const latest = (col: string, table: string, where = '') => `(SELECT toString(argMax(${col}, fetched_at)) FROM ${table} ${where})`;
  const queries: Record<string, string> = {
    platforms: top('platform', 'events_executions', '', 2),
    topics: top('topic_id', 'events_executions', '', 2),
    prompts: top('prompt_id', 'events_executions', '', 3),
    prompt: top('prompt_id', 'events_executions'),
    executions: `(SELECT arrayStringConcat(groupArray(toString(execution_id)), ',') FROM (SELECT execution_id, max(event_time) t FROM events_citations WHERE ${W} AND execution_id IN (SELECT execution_id FROM events_mentions WHERE ${W}) GROUP BY execution_id ORDER BY t DESC, execution_id LIMIT 3))`,
    own_brand: top('brand_id', 'events_mentions', 'AND is_primary_brand = 1'),
    rival_brands: top('brand_id', 'events_mentions', 'AND is_primary_brand = 0', 2),
    domain: top('source_domain', 'events_citations'),
    domains: top('source_domain', 'events_citations', '', 2),
    content_type: top('content_type', 'events_citations'),
    source_type: top('source_type', 'events_citations'),
    normalized_url: top('normalized_url', 'events_citation_mentions'),
    query_normalized: top('query_normalized', 'events_fanouts'),
    product: top('product_id', 'events_shopping_products'),
    products: top('product_id', 'events_shopping_products', '', 2),
    merchant: top('merchant_id', 'events_shopping_merchants'),
    category: `(SELECT toString(any(c)) FROM (SELECT arrayJoin(category_ids) AS c FROM dim_shopping_products WHERE ${W}))`,
    answer_id: `(SELECT toString(argMax(answer_id, event_time)) FROM perception_answers WHERE ${W})`,
    claim_key: top('claim_key', 'perception_statements'),
    group_id: top('group_id', 'perception_term_map'),
    term_kind: top('kind', 'perception_term_map'),
    verdict: top('verdict', 'perception_verdicts'),
    bot_platform: top('bot_platform', 'ai_traffic_daily', "AND visitor_type = 'bot'"),
    page_path: top('page_path', 'ai_traffic_events'),
    ai_host: top('domain(page_url)', 'ai_traffic_events'),
    site_id: top('site_id', 'audit_url_snapshots'),
    crawl_id: `(SELECT toString(max(crawl_id)) FROM audit_url_snapshots WHERE ${W})`,
    crawl_ids: `(SELECT arrayStringConcat(groupArray(2)(toString(c)), ',') FROM (SELECT DISTINCT crawl_id c FROM audit_url_snapshots WHERE ${W} ORDER BY c DESC))`,
    audit_path: top('path', 'audit_url_snapshots'),
    audit_folder: top('path_1', 'audit_url_snapshots'),
    issue_id: top('issue_id', 'audit_issue_instances'),
    check_id: top('check_id', 'audit_issue_instances'),
    gsc_site: top('site_url', 'gsc_totals_daily'),
    bing_site: top('site_url', 'bing_totals_daily'),
    property: top('property_id', 'ga_traffic_daily'),
    gsc_query: top('query', 'gsc_facts', "AND date >= today() - 30 AND query != ''"),
    gsc_page: top('page', 'gsc_facts', 'AND date >= today() - 30'),
    gsc_country: top('country', 'gsc_facts', 'AND date >= today() - 30'),
    gsc_device: top('device', 'gsc_facts', 'AND date >= today() - 30'),
    ga_channel: top('channel', 'ga_traffic_daily'),
    ga_medium: top('medium', 'ga_traffic_daily'),
    ga_source: top('source', 'ga_traffic_daily'),
    page_host: top('host', 'page_daily'),
    page_path_daily: top('path', 'page_daily', "AND path != '/'"),
    seo_kw_fetch: latest('fetch_id', 'seo_keywords'),
    seo_kw_market: latest('market', 'seo_keywords'),
    seo_rank_fetch: latest('fetch_id', 'seo_rankings'),
    seo_rank_market: latest('market', 'seo_rankings'),
    seo_rank_domain: latest('domain', 'seo_rankings'),
    seo_serp_fetch: latest('fetch_id', 'seo_serps'),
    seo_serp_market: latest('market', 'seo_serps'),
    seo_serp_keyword: latest('keyword', 'seo_serps'),
    seo_dm_fetch: latest('fetch_id', 'seo_domain_metrics'),
    seo_dm_market: latest('market', 'seo_domain_metrics'),
    seo_dm_domain: latest('domain', 'seo_domain_metrics'),
    seo_rd_fetch: latest('fetch_id', 'seo_referring_domains'),
    seo_rd_target: latest('target', 'seo_referring_domains'),
  };
  const out: Values = {};
  await Promise.all(
    Object.entries(queries).map(async ([k, q]) => {
      const row = await one(`SELECT ${q} AS v`);
      out[k] = row.v ? String(row.v) : undefined;
    }),
  );
  const url = await one(`SELECT toString(any(url)) AS v FROM events_citations WHERE ${W} AND source_domain = ${sqlStr(out.domain ?? '')}`);
  out.domain_url = url.v ? String(url.v) : undefined;
  // SEO Research tables are global and may be empty: still render and run those endpoints.
  for (const k of ['kw', 'rank', 'serp', 'dm']) out[`seo_${k}_market`] ||= 'us';
  for (const k of ['seo_rank_domain', 'seo_dm_domain', 'seo_rd_target']) out[k] ||= 'example.com';
  out.seo_serp_keyword ||= 'example';
  return out;
}

// ── Parameter sets ───────────────────────────────────────────────────────────

const day = (d: Date) => d.toISOString().slice(0, 10);
function windowOf(days: number, end = new Date(Date.now() - 2 * 86_400_000)) {
  const to = new Date(end);
  const from = new Date(to.getTime() - (days - 1) * 86_400_000);
  const prevTo = new Date(from.getTime() - 86_400_000);
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * 86_400_000);
  return { from: day(from), to: day(to), prevFrom: day(prevFrom), prevTo: day(prevTo) };
}

/** Values a template compares each parameter with (`p == 'x'`, `p in ('a', 'b')`). */
function comparedValues(def: PipeDefinition): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (name: string, v: PyValue) => {
    if (typeof v !== 'string' && typeof v !== 'bigint') return;
    const set = out.get(name) ?? new Set<string>();
    set.add(String(v));
    out.set(name, set);
  };
  for (const n of def.nodes) {
    if (!n.templated) continue;
    walkExprs(parseTemplate(nodeTemplate(n), def.name), (e) => {
      if (e.k !== 'cmp') return;
      const sides = [e.first, ...e.ops.map((o) => o.right)];
      const name = sides.find((s) => s.k === 'name');
      if (!name || name.k !== 'name') return;
      for (const s of sides) {
        if (s.k === 'const') add(name.name, s.value);
        if (s.k === 'seq') s.items.forEach((i) => i.k === 'const' && add(name.name, i.value));
      }
    });
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}

const DATE_PARAMS: Record<string, 'from' | 'to' | 'prevFrom' | 'prevTo'> = {
  date_from: 'from', date_to: 'to', exec_from: 'from', exec_to: 'to',
  prev_date_from: 'prevFrom', prev_date_to: 'prevTo', prev_from: 'prevFrom',
};

/** A realistic value for one parameter of one endpoint, or undefined to leave it out. */
function valueFor(def: PipeDefinition, p: PipeDefinition['params'][number], v: Values, ws: string): string | undefined {
  const isArray = p.type?.startsWith('Array') ?? false;
  const seo = def.name.startsWith('seo_') ? def.name.replace(/^seo_|_by_fetch$/g, '') : '';
  const seoKey = { keywords: 'kw', rankings: 'rank', serps: 'serp', domain_metrics: 'dm', referring_domains: 'rd' }[seo];
  const first = (s?: string) => s?.split(',')[0];
  switch (p.name) {
    case 'workspace_id': return ws;
    case 'platform': return p.type === 'String' ? v.bot_platform : v.platforms;
    case 'topic_id': return v.topics;
    case 'prompt_ids': case 'topic_prompt_ids': return v.prompts;
    case 'prompt_id': return v.prompt;
    case 'execution_id': return first(v.executions);
    case 'execution_ids': return v.executions;
    case 'brand_id': return isArray ? [v.own_brand, first(v.rival_brands)].filter(Boolean).join(',') : v.own_brand;
    case 'brand_ids': case 'brands': return [v.own_brand, v.rival_brands].filter(Boolean).join(',');
    case 'own_brand_id': return v.own_brand;
    case 'domain': return seoKey ? undefined : v.domain;
    case 'domains': return seoKey ? v[`seo_${seoKey}_domain`] : v.domains;
    case 'domain_sub': return v.domain?.split('.')[0];
    case 'source_domain': return v.domain;
    case 'url': return v.domain_url;
    case 'normalized_url': return v.normalized_url;
    case 'content_type': return def.reads.some((r) => r.startsWith('events_citations')) ? v.content_type : 'text/html';
    case 'source_type': return v.source_type;
    case 'query_normalized': return v.query_normalized;
    case 'product_id': return isArray ? v.products : v.product;
    case 'merchant_id': return v.merchant;
    case 'category_id': return v.category;
    case 'answer_id': return v.answer_id;
    case 'claim_key': return v.claim_key;
    case 'group_id': return v.group_id;
    case 'kind': return v.term_kind;
    case 'verdict': return v.verdict;
    case 'site_id': return v.site_id;
    case 'crawl_id': return v.crawl_id;
    case 'crawl_ids': return v.crawl_ids;
    case 'issue_id': return v.issue_id;
    case 'checks': return v.check_id;
    case 'only': return 'failing';
    case 'folder': case 'folder_not': return v.audit_folder ? `/${v.audit_folder}` : undefined;
    case 'path': return def.reads.includes('ai_traffic_events') ? v.page_path : def.reads.includes('audit_url_snapshots') && !def.reads.includes('page_daily') ? v.audit_path : v.page_path_daily;
    case 'host': return def.reads.includes('page_daily') ? v.page_host : v.ai_host;
    case 'site_url': return def.name.startsWith('bing_') ? v.bing_site : v.gsc_site;
    case 'property_id': return v.property;
    case 'country': return def.reads.some((r) => r.startsWith('ga_')) ? 'United States' : v.gsc_country;
    case 'device': return def.reads.some((r) => r.startsWith('ga_')) ? 'mobile' : v.gsc_device;
    case 'channel': return v.ga_channel;
    case 'medium': return v.ga_medium;
    case 'source_in': return v.ga_source;
    case 'source_eq': return v.ga_source;
    case 'source_contains': return v.ga_source?.slice(0, 3);
    case 'query_eq': case 'query_not_eq': case 'text_eq': case 'text_not_eq': return v.gsc_query;
    case 'query_contains': case 'query_not_contains': case 'text_contains': case 'text_not_contains': return v.gsc_query?.split(' ')[0];
    case 'query_contains_any': case 'query_not_contains_any': return [v.gsc_query?.split(' ')[0], 'how'].filter(Boolean).join(',');
    case 'page_eq': case 'page_not_eq': case 'url_is': return v.gsc_page;
    case 'page_contains': case 'page_not_contains': case 'url_contains': case 'url_not_contains': case 'url_like': return 'blog';
    case 'url_starts_with': return v.gsc_page?.slice(0, 20);
    case 'grp_contains': case 'grp_not_contains': return 'blog,pricing';
    case 'grp_equals': return v.gsc_page;
    case 'group_rules': return JSON.stringify([[1, 'c', 'blog'], [1, 'n', 'tag'], [2, 'e', v.gsc_page ?? '/']]);
    case 'group_matches': return JSON.stringify(['all', 'any']);
    case 'f_field': return 'clicks';
    case 'f_op': return 'gt';
    case 'f_v1': return '0';
    case 'f_v2': return '0';
    case 'fetch_ids': return seoKey ? v[`seo_${seoKey}_fetch`] : undefined;
    case 'market': return seoKey ? v[`seo_${seoKey}_market`] : undefined;
    case 'keyword': return v.seo_serp_keyword;
    case 'target': return v.seo_rd_target;
    case 'search': return 'a';
    case 'status': return 'completed';
    case 'state': return 'open';
    case 'visitor_type': return 'bot';
    case 'currency': return 'USD';
    case 'status_code': return '200';
    case 'recent_from': return `${windowOf(30).from} 00:00:00`;
  }
  if (p.name in DATE_PARAMS) {
    const w = windowOf(30)[DATE_PARAMS[p.name]];
    return p.type === 'DateTime' ? `${w} 00:00:00` : w;
  }
  if (p.type?.startsWith('Int') || p.type?.startsWith('UInt')) return p.name === 'offset' ? '5' : p.name === 'days' ? '14' : '5';
  if (p.type?.startsWith('Float')) return p.name.startsWith('max') ? (p.name === 'max_ctr' ? '0.5' : '20') : '1';
  return undefined;
}

interface Variant {
  label: string;
  params: PipeParams;
}

function variants(def: PipeDefinition, v: Values, ws: string): Variant[] {
  const enums = comparedValues(def);
  const base: PipeParams = {};
  for (const p of def.params) {
    if (p.required || p.name in DATE_PARAMS) {
      const value = valueFor(def, p, v, ws);
      if (value !== undefined) base[p.name] = value;
    }
  }
  const out: Variant[] = [{ label: 'base (30 days)', params: base }];

  const w90 = windowOf(90);
  const long: PipeParams = { ...base };
  for (const [k, part] of Object.entries(DATE_PARAMS)) {
    if (long[k] !== undefined) long[k] = String(long[k]).length > 10 ? `${w90[part]} 00:00:00` : w90[part];
  }
  out.push({ label: 'base (90 days)', params: long });

  // Up to today and back a year, so sparse sources (Bing, a single execution) have rows to compare.
  const year = windowOf(365, new Date());
  const wide: PipeParams = { ...base };
  for (const [k, part] of Object.entries(DATE_PARAMS)) {
    if (wide[k] !== undefined) wide[k] = String(wide[k]).length > 10 ? `${year[part]} 00:00:00` : year[part];
  }
  out.push({ label: 'base (365 days to today)', params: wide });

  const all: PipeParams = { ...base };
  for (const p of def.params) {
    if (p.required || p.name in DATE_PARAMS) continue;
    const compared = enums.get(p.name);
    if (compared?.length) {
      for (const c of compared) out.push({ label: `${p.name}=${c}`, params: { ...base, [p.name]: c } });
      all[p.name] ??= compared[0];
      continue;
    }
    const value = p.type ? valueFor(def, p, v, ws) : '1';
    if (value === undefined) continue;
    out.push({ label: `${p.name}`, params: { ...base, [p.name]: value } });
    all[p.name] = value;
    if (p.type === 'String' && /search|contains|_eq$|^url|^page|^query|claim|text/.test(p.name)) {
      out.push({ label: `${p.name} (awkward string)`, params: { ...base, [p.name]: `it's 50% "a\\b"_\`x\`` } });
    }
  }
  if (Object.keys(all).length > Object.keys(base).length) out.push({ label: 'all filters', params: all });

  // Every comparable value combined with every filter on, where the template branches on both.
  for (const [name, values] of enums) {
    for (const c of values.slice(1)) out.push({ label: `all filters, ${name}=${c}`, params: { ...all, [name]: c } });
  }

  // The app never sends this (assertWorkspaceScoped), but the zero-UUID default must behave alike.
  const unscoped = { ...base };
  delete unscoped.workspace_id;
  out.push({ label: 'missing workspace_id', params: unscoped });

  const optionalReq = def.params.find((p) => p.required && p.name !== 'workspace_id' && p.default === undefined);
  if (optionalReq) {
    const rest = { ...base };
    delete rest[optionalReq.name];
    out.push({ label: `missing ${optionalReq.name}`, params: rest });
  }
  const typed = def.params.find((p) => p.required && p.type === 'Date');
  if (typed) out.push({ label: `bad ${typed.name}`, params: { ...base, [typed.name]: '2026-1-1' } });
  return out;
}

// ── Comparison ───────────────────────────────────────────────────────────────

function norm(x: unknown): unknown {
  if (typeof x === 'string' && /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(x) && x.length < 25) return Number(x);
  if (Array.isArray(x)) return x.map(norm);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, norm(y)]));
  return x;
}
function key(x: unknown): string {
  return JSON.stringify(x, (_k, y) => (typeof y === 'number' ? Number(y.toPrecision(6)) : y));
}
function close(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b), 1e-3);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}
function sameRows(a: Record<string, unknown>[], b: Record<string, unknown>[]): string | null {
  if (a.length !== b.length) return `row count ${a.length} vs ${b.length}`;
  const ka = a.map(norm);
  const kb = b.map(norm);
  const cols = (r: unknown) => Object.keys(r as object).join(',');
  if (ka.length && cols(ka[0]) !== cols(kb[0])) return `columns [${cols(ka[0])}] vs [${cols(kb[0])}]`;
  const sa = [...ka].sort((x, y) => key(x).localeCompare(key(y)));
  const sb = [...kb].sort((x, y) => key(x).localeCompare(key(y)));
  for (let i = 0; i < sa.length; i++) if (!close(sa[i], sb[i])) return `row differs: ${key(sa[i]).slice(0, 300)} vs ${key(sb[i]).slice(0, 300)}`;
  return null;
}

type Outcome = { label: string; status: 'match' | 'both-error' | 'mismatch' | 'nondeterministic'; rows?: number; detail?: string };

async function check(name: string, variant: Variant): Promise<Outcome> {
  const tb = await callEndpoint(name, variant.params);
  let sql: string | null = null;
  let renderError: string | null = null;
  try {
    sql = renderPipe(name, variant.params).sql;
  } catch (e) {
    if (!(e instanceof PipeParamError)) throw e;
    renderError = e.message;
  }
  if (renderError !== null) {
    return !tb.ok && tb.status === 400
      ? { label: variant.label, status: 'both-error', detail: `ours: ${renderError} | tinybird: ${tb.error.slice(0, 120)}` }
      : { label: variant.label, status: 'mismatch', detail: `ours raised ${renderError}, Tinybird answered ${tb.ok ? `${tb.rows.length} rows` : tb.status}` };
  }
  const ours = await runSelect(sql!);
  if (!tb.ok || !ours.ok) {
    if (!tb.ok && !ours.ok) return { label: variant.label, status: 'both-error', detail: `tinybird ${tb.status}: ${tb.error.slice(0, 120)} | ours ${ours.status}: ${ours.error.slice(0, 120)}` };
    return { label: variant.label, status: 'mismatch', detail: tb.ok ? `ours failed: ${(ours as { error: string }).error}` : `tinybird failed ${tb.status}: ${tb.error}` };
  }
  let diff = sameRows(tb.rows, ours.rows);
  if (diff) {
    const [tb2, ours2] = await Promise.all([callEndpoint(name, variant.params), runSelect(sql!)]);
    if (tb2.ok && ours2.ok) {
      if (!sameRows(tb2.rows, ours2.rows)) return { label: variant.label, status: 'match', rows: tb2.rows.length, detail: 'matched on retry' };
      if (sameRows(tb.rows, tb2.rows)) return { label: variant.label, status: 'nondeterministic', rows: tb.rows.length, detail: `endpoint differs from itself; ours: ${diff}` };
      diff = sameRows(tb2.rows, ours2.rows);
    }
    return { label: variant.label, status: 'mismatch', rows: tb.rows.length, detail: diff ?? undefined };
  }
  return { label: variant.label, status: 'match', rows: tb.rows.length };
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function main() {
  const ws = arg('workspace');
  if (!ws || !HOST || !READ || !SQL_TOKEN) throw new Error('need --workspace, TINYBIRD_HOST, TINYBIRD_READ_TOKEN and TINYBIRD_DELETE_TOKEN');
  const only = arg('only')?.split(',');
  const values = await discover(ws);
  const absent = Object.entries(values).filter(([, x]) => x === undefined).map(([k]) => k);
  console.log(`workspace ${ws}: ${absent.length ? `no data for ${absent.join(', ')}` : 'data for every value'}`);

  const endpoints = Object.values(PIPES).filter((p) => p.kind === 'endpoint' && (!only || only.includes(p.name)));
  const jobs = endpoints.flatMap((def) => variants(def, values, ws).map((variant) => ({ def, variant })));
  console.log(`${endpoints.length} endpoints, ${jobs.length} parameter sets`);
  let done = 0;
  const results = await pool(jobs, Number(arg('concurrency') ?? 6), async ({ def, variant }) => {
    let outcome: Outcome;
    try {
      outcome = await check(def.name, variant);
    } catch (e) {
      outcome = { label: variant.label, status: 'mismatch', detail: `harness error: ${(e as Error).message}` };
    }
    if (++done % 50 === 0) console.log(`  ${done}/${jobs.length}`);
    return { endpoint: def.name, params: variant.params, ...outcome };
  });

  const byEndpoint = new Map<string, typeof results>();
  for (const r of results) byEndpoint.set(r.endpoint, [...(byEndpoint.get(r.endpoint) ?? []), r]);
  let passing = 0;
  for (const [name, rs] of byEndpoint) {
    const bad = rs.filter((r) => r.status === 'mismatch');
    const nondet = rs.filter((r) => r.status === 'nondeterministic');
    const withRows = rs.filter((r) => (r.rows ?? 0) > 0).length;
    if (!bad.length) passing++;
    const tag = bad.length ? 'MISMATCH' : nondet.length ? 'ok*' : 'ok';
    console.log(`${tag.padEnd(9)} ${name.padEnd(36)} ${rs.length} sets, ${withRows} with rows${nondet.length ? `, ${nondet.length} non-deterministic` : ''}`);
    for (const r of [...bad, ...nondet]) console.log(`            [${r.label}] ${r.detail}`);
  }
  console.log(`\n${passing}/${byEndpoint.size} endpoints match on every parameter set (${results.length} sets)`);
  const out = arg('out');
  if (out) writeFileSync(out, JSON.stringify({ workspace: ws, values, results }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
