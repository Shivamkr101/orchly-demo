/**
 * Parameter sets for calling every endpoint against the fixtures: the required parameters only,
 * then with a date range, then with the common filters each endpoint declares. Values point at the
 * fixture rows (fixtures.json), so most reads return something.
 */
import { PipeParamError } from '@/lib/analytics/errors';
import type { PipeParams } from '@/lib/analytics/params';
import type { PipeDefinition, PipeParamInfo } from '@/lib/analytics/pipe-types';
import { renderPipe } from '@/lib/analytics/render';

export const WS = '11111111-1111-4111-8111-111111111111';
export const SITE_URL = 'sc-domain:acme.example';
export const BING_SITE = 'https://acme.example/';
export const ACME = '44444444-4444-4444-8444-444444444401';
export const GLOBEX = '44444444-4444-4444-8444-444444444402';
const TOPIC = '22222222-2222-4222-8222-222222222201';
const PROMPT = '33333333-3333-4333-8333-333333333301';
const PROMPT_2 = '33333333-3333-4333-8333-333333333302';
const EXECUTION = '55555555-5555-4555-8555-555555555501';
const PRODUCT = '77777777-7777-4777-8777-777777777701';

const RANGE = { date_from: '2026-10-01', date_to: '2026-10-02', prev_date_from: '2026-09-29', prev_date_to: '2026-09-30' };

/** Values by parameter name; arrays go to Array() params, and the first element to scalar ones. */
const BY_NAME: Record<string, string | number | string[]> = {
  workspace_id: WS,
  ...RANGE,
  prev_from: '2026-09-29',
  exec_from: '2026-10-01',
  exec_to: '2026-10-02',
  recent_from: '2026-09-01 00:00:00',
  site_url: SITE_URL,
  property_id: 'properties/123',
  brand_id: [ACME],
  own_brand_id: ACME,
  brand_ids: [ACME, GLOBEX],
  brands: [ACME, GLOBEX],
  crawl_id: 1,
  crawl_ids: ['1'],
  site_id: '66666666-6666-4666-8666-666666666601',
  issue_id: 'missing_meta_description',
  path: '/pricing',
  domain: 'acme.example',
  domains: ['acme.example', 'reddit.com'],
  domain_sub: 'reddit',
  execution_ids: [EXECUTION],
  fetch_ids: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa04', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa05'],
  keyword: 'frp grating',
  market: 'us',
  target: 'acme.example',
  normalized_url: 'reddit.com/r/engineering/comments/abc/frp_grating',
  query_normalized: 'best frp grating 2026',
  product_id: [PRODUCT],
  prompt_id: PROMPT,
  prompt_ids: [PROMPT, PROMPT_2],
  topic_id: [TOPIC],
  platform: ['chatgpt'],
  country: ['us'],
  device: ['DESKTOP'],
  dimension: 'page',
  limit: 10,
  offset: 0,
  granularity: 'day',
};

/** The common filters set C adds, when an endpoint declares them. */
const FILTERS = ['platform', 'country', 'topic_id', 'prompt_ids', 'limit', 'offset', 'granularity', 'device'];

function valueFor(p: PipeParamInfo): string | number | string[] {
  const known = BY_NAME[p.name];
  const isArray = p.type?.startsWith('Array') ?? false;
  if (known !== undefined) {
    if (Array.isArray(known)) return isArray ? known : known[0];
    if (p.type === 'DateTime' && typeof known === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(known)) return `${known} 00:00:00`;
    return isArray ? [String(known)] : known;
  }
  if (p.default !== undefined) return typeof p.default === 'boolean' ? String(p.default) : p.default;
  switch (p.type?.replace(/^Array\((.*)\)$/, '$1')) {
    case 'Date': return isArray ? ['2026-10-01'] : '2026-10-01';
    case 'DateTime': return '2026-10-01 00:00:00';
    case 'Int8': case 'Int16': case 'Int32': case 'Int64': case 'UInt8': case 'UInt16': case 'UInt32': case 'UInt64':
    case 'Float32': case 'Float64':
      return isArray ? ['1'] : 1;
    default: return isArray ? ['x'] : 'x';
  }
}

/** The parameters of a pipe and of every pipe it reads (a required one anywhere is required). */
function allParams(def: PipeDefinition, pipes: Readonly<Record<string, PipeDefinition>>, seen = new Set<string>()): PipeParamInfo[] {
  if (seen.has(def.name)) return [];
  seen.add(def.name);
  return [...def.params, ...def.reads.filter((r) => pipes[r]).flatMap((r) => allParams(pipes[r], pipes, seen))];
}

export function paramSets(def: PipeDefinition, pipes: Readonly<Record<string, PipeDefinition>>): Array<{ label: string; params: PipeParams }> {
  const params = allParams(def, pipes);
  const required = Object.fromEntries(params.filter((p) => p.required && p.default === undefined).map((p) => [p.name, valueFor(p)]));
  required.workspace_id = WS;
  const declared = new Map(params.map((p) => [p.name, p]));
  const add = (base: PipeParams, names: string[]) => {
    const out = { ...base };
    for (const k of names) if (declared.has(k)) out[k] = valueFor(declared.get(k)!);
    return out;
  };
  // A date range is part of every call the app makes: most endpoints read it without a default.
  let base = add(required, ['date_from', 'date_to']);
  // A parameter some node reads without a default is required in practice: add what the renderer names.
  for (let k = 0; k < 5; k++) {
    try {
      renderPipe(def.name, base, pipes);
      break;
    } catch (e) {
      if (!(e instanceof PipeParamError) || !e.params.length) break;
      base = add(base, e.params);
    }
  }
  return [
    { label: 'range', params: base },
    { label: 'filters', params: add(base, FILTERS) },
    { label: 'comparison', params: add(base, ['prev_date_from', 'prev_date_to', 'prev_from', 'exec_from', 'exec_to']) },
  ];
}
