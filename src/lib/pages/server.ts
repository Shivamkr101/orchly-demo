/**
 * The Pages feature's server side: validated filters into pages pipe parameters, read and cached.
 * page_daily is precomputed, and one pipe call returns both periods' paged rows plus the total.
 * Answers are cached under the 'pages' data version for at most 15 minutes: the hourly page_daily
 * copy bumps nothing, so a sync's rows reach Pages within about an hour and a quarter.
 */
import '@edition/pages';
import { cachedQueryPipe, queryPipe, type PipeName } from '@/lib/tinybird/query';
import { invalidate, withCache } from '@/lib/cache/redis-cache';
import { GSC_PROVIDER } from '@/lib/gsc/client';
import { GA_PROVIDER } from '@/lib/ga4/client';
import type { Period } from '@/lib/gsc/dashboard';
import { allMetrics, isTextFilter, splitField, type Filter, type PageRow } from './fields';
import { foldContextContributions, loadContextContributions, type WorkspaceContext } from './extensions';
import { bareHost } from '@/lib/url';
import { createTtlInstanceCache } from '@/lib/cache/ttl-instance-cache';
import type { Db } from '@/lib/supabase/db';

export type { WorkspaceContext } from './extensions';

const VIEW_TTL_SECONDS = 600;
const CONTEXT_TTL_SECONDS = 300;
/** How long a route may serve a cached Pages answer after the hourly page_daily copy lands new rows. */
export const PAGES_VIEW_TTL_SECONDS = 900;
const LOCAL_CONTEXT_MS = 30_000;
const localContexts = createTtlInstanceCache<WorkspaceContext>(LOCAL_CONTEXT_MS, 500);

/**
 * The workspace's primary domain, connected sources and what paid features add (Site Health's latest
 * crawl). Small reads, run together, cached in Redis and memoised in process for 30 seconds, so a
 * drawer opened next to the table costs nothing.
 */
export function workspaceContext(admin: Db, workspaceId: string): Promise<WorkspaceContext> {
  return localContexts(workspaceId, () => loadWorkspaceContext(admin, workspaceId));
}

/** The key carries the context's shape, so a deploy that changes it never reads an older one. */
const contextKey = (workspaceId: string) => `pagesctx:v2:${workspaceId}`;

/** Drop both cached copies, after something a contributor reads has changed. */
export async function forgetWorkspaceContext(workspaceId: string): Promise<void> {
  localContexts.forget(workspaceId);
  await invalidate(contextKey(workspaceId));
}

function loadWorkspaceContext(admin: Db, workspaceId: string): Promise<WorkspaceContext> {
  return withCache<WorkspaceContext>(contextKey(workspaceId), CONTEXT_TTL_SECONDS, async () => {
    const [profile, connections, contributions] = await Promise.all([
      admin.from('brand_profiles').select('brand_url').eq('workspace_id', workspaceId).maybeSingle(),
      admin.from('connections').select('provider').eq('workspace_id', workspaceId).eq('is_active', true).in('provider', [GSC_PROVIDER, GA_PROVIDER]),
      loadContextContributions(admin, workspaceId),
    ]);
    const providers = new Set(((connections.data ?? []) as { provider: string }[]).map((c) => c.provider));
    return foldContextContributions({
      host: bareHost((profile.data as { brand_url?: string } | null)?.brand_url),
      // AI search is always on: prompts and citations are Orchly's own data.
      sources: { gsc: providers.has(GSC_PROVIDER), ga4: providers.has(GA_PROVIDER), ai: true },
      pipeParams: {},
    }, contributions);
  });
}

/**
 * Filters to pipe parameters. Metric filters travel as four parallel lists, JOINED HERE into strings:
 * the shared cache key sorts array values, which would make two different filter sets share a key.
 * "new" and "lost" compare a metric with its own previous value, so they are sent on the base name.
 */
export function filterParams(filters: Filter[]): Record<string, string> {
  const fields: string[] = [];
  const ops: string[] = [];
  const v1: string[] = [];
  const v2: string[] = [];
  const text: Record<string, string> = {};

  for (const f of filters) {
    if (isTextFilter(f)) {
      if (f.field === 'url') {
        const key = { contains: 'url_contains', not_contains: 'url_not_contains', starts_with: 'url_starts_with', is: 'url_is' }[f.op as 'contains'];
        if (key && f.text) text[key] = f.op === 'starts_with' || f.op === 'is' ? normalisePath(f.text) : f.text;
      } else {
        text[f.op === 'is_not' ? 'folder_not' : 'folder'] = f.text === '' ? '__root__' : f.text;
      }
      continue;
    }
    const split = splitField(f.field);
    if (!split) continue;
    fields.push(f.op === 'new' || f.op === 'lost' ? split.metric : f.field);
    ops.push(f.op);
    v1.push(String(f.value ?? 0));
    v2.push(String(f.value2 ?? 0));
  }

  return {
    ...text,
    ...(fields.length ? { f_field: fields.join(','), f_op: ops.join(','), f_v1: v1.join(','), f_v2: v2.join(',') } : {}),
  };
}

/** A URL or path typed by a person, keyed the way page_daily keys pages. */
export function normalisePath(input: string): string {
  let p = input.trim();
  try {
    if (/^https?:\/\//i.test(p)) p = new URL(p).pathname;
  } catch { /* keep as typed */ }
  p = p.split(/[?#]/)[0].toLowerCase().replace(/\/+/g, '/');
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 1) p = p.replace(/\/$/, '');
  return p;
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

const valueKeys = () => allMetrics().flatMap((m) => [m.key, `${m.key}_prev`, `${m.key}_trend`]);

export async function readPages(opts: {
  workspaceId: string;
  host: string | null;
  /** The workspace context's pipeParams: what registered sources need to fill their columns. */
  pipeParams?: Record<string, string>;
  period: Period;
  filters: Filter[];
  sort: string;
  order: 'asc' | 'desc';
  limit: number;
  offset: number;
  /** Skip the per-pipe cache: for callers that cache their whole answer instead. */
  uncached?: boolean;
}): Promise<{ rows: PageRow[]; total: number }> {
  const read = opts.uncached
    ? (pipe: PipeName, params: Record<string, string | number | undefined>) => queryPipe<Record<string, unknown>>(pipe, params)
    : (pipe: PipeName, params: Record<string, string | number | undefined>) => cachedQueryPipe<Record<string, unknown>>(pipe, params, VIEW_TTL_SECONDS);
  const raw = await read('pages', {
    workspace_id: opts.workspaceId,
    host: opts.host ?? undefined,
    ...opts.pipeParams,
    ...opts.period,
    ...filterParams(opts.filters),
    sort: opts.sort,
    sort_order: opts.order,
    limit: opts.limit,
    offset: opts.offset,
  });

  const keys = valueKeys();
  return {
    total: raw.length ? Number(raw[0].total_rows ?? raw.length) : 0,
    rows: raw.map((r) => ({
      path: String(r.path),
      folder: String(r.folder ?? ''),
      values: Object.fromEntries(keys.map((k) => [k, numOrNull(r[k])])),
    })),
  };
}

/** The folder filter's options. Read by the folders route, which caches the whole answer. */
export function readFolders(opts: { workspaceId: string; host: string | null; period: Period }): Promise<{ folder: string; pages: number }[]> {
  return queryPipe<{ folder: string; pages: number }>('pages_folders', {
    workspace_id: opts.workspaceId,
    host: opts.host ?? undefined,
    ...opts.period,
  });
}
