// Shared request context for the /api/shopping/* routes and the public API's shopping endpoints.
// App routes resolve the caller through route() (the workspace context: one Redis round trip when warm
// for membership, plan, brands and topics), then look the whole answer up in the view cache, keyed on the RAW request
// params. Only a cache miss builds the ShoppingContext (merchant map, prompt tag scope), so a warm
// request never touches Postgres.

import { NextResponse } from 'next/server';
import { RouteError } from '@/lib/route/error';
import { getWorkspaceContext, type WorkspaceContext } from '@/lib/workspace-context';
import { workspaceCanAccess } from '@/lib/entitlements/server';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { hashParams, withViewCache } from '@/lib/cache/redis-cache';
import type { Db } from '@/lib/supabase/db';
import { utcDay } from '@/lib/dates/utc';

export interface BrandInfo {
  brand_id: string;
  name: string;
  domain: string | null;
  isPrimary: boolean;
  kind: string;
}
export interface MerchantInfo {
  merchant_id: string;
  name: string;
  domain: string | null;
  isOwn: boolean;
}

export interface ShoppingContext {
  /** Admin client, handed out only after membership is verified. */
  supabase: Db;
  workspaceId: string;
  brandId: string | null;          // selected brand (own by default)
  brandsById: Map<string, BrandInfo>;
  merchantsById: Map<string, MerchantInfo>;
  topicNames: Map<string, string>;
  startDate: string;
  endDate: string;
  platform?: string;               // csv of platforms; undefined = all
  topicId: string;                 // 'all' or csv of topic ids
  promptIds?: string[];            // tag filter resolved to prompt ids; undefined = no tag filter
  granularity?: string;            // day | week | month
}

export const UNBRANDED_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Shopping views are retired by the 'shopping' data version (catalog sync, and new shopping rows at
 * ingest, throttled; see data-version.ts). The throttle can leave the tail of a burst of runs out of
 * a cached answer, so the TTL bounds that at an hour rather than the view cache's 6 h default.
 */
export const SHOPPING_VIEW_TTL_SECONDS = 60 * 60;
/** A tag, branding or intent filter resolves to prompt ids, which change without a version bump. */
const SCOPED_VIEW_TTL_SECONDS = 15 * 60;

/** The plan gate for route() handlers: membership is already proven, so only the plan is checked. */
export async function requireShopping(wctx: WorkspaceContext): Promise<void> {
  const access = await workspaceCanAccess(wctx.admin, wctx.workspaceId, 'shopping', wctx);
  if (!access.allowed) throw new RouteError(403, 'upgrade_required', 'upgrade_required');
}

/**
 * Auth + membership + plan gate for the catalog import's multipart upload, whose workspace id is a
 * form field route() cannot read.
 */
export async function authorizeShopping(
  workspaceId: string,
): Promise<{ db: Db; userId: string; wctx: WorkspaceContext } | { error: NextResponse }> {
  const wctx = await getWorkspaceContext({ id: workspaceId });
  if ('error' in wctx) return { error: NextResponse.json({ error: wctx.error }, { status: wctx.status }) };
  const access = await workspaceCanAccess(wctx.admin, wctx.workspaceId, 'shopping', wctx);
  if (!access.allowed) {
    return { error: NextResponse.json({ error: 'upgrade_required', feature: 'shopping', plan: access.planName }, { status: 403 }) };
  }
  return { db: wctx.admin, userId: wctx.userId, wctx };
}

/** The request's window as days. */
export function requestDates(sp: URLSearchParams): { startDate: string; endDate: string } {
  const s = sp.get('start_date');
  const e = sp.get('end_date');
  if (!s || !e) throw new RouteError(400, 'start_date and end_date are required');
  return { startDate: s.slice(0, 10), endDate: e.slice(0, 10) };
}

/** Params every Shopping view depends on, whatever the view. */
const COMMON_KEYS = ['start_date', 'end_date', 'model', 'topic_id', 'brand_name', 'brand_domain', 'tag_id', 'branding', 'intent'];
const LIST_KEYS = new Set(['model', 'topic_id', 'tag_id', 'branding', 'intent']);

/**
 * The view-cache params for a request: its raw params (normalised, so '2026-09-01T00:00' and
 * '2026-09-01', or 'a,b' and 'b,a', share an entry) plus a fingerprint of what the context labels
 * rows with (brands, topics). Nothing here needs Postgres, which is what lets the cache be checked
 * before the ShoppingContext is built.
 */
export function viewParams(sp: URLSearchParams, wctx: Pick<WorkspaceContext, 'trackedBrands' | 'topics'>, extraKeys: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of [...COMMON_KEYS, ...extraKeys]) {
    const raw = sp.get(k);
    if (raw == null || raw === '' || raw === 'all') continue;
    if (k === 'start_date' || k === 'end_date') out[k] = raw.slice(0, 10);
    else if (LIST_KEYS.has(k)) out[k] = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].sort().join(',');
    else out[k] = raw;
  }
  out.ctx = contextFingerprint(wctx);
  return out;
}

function contextFingerprint(wctx: Pick<WorkspaceContext, 'trackedBrands' | 'topics'>): string {
  return hashParams({
    b: wctx.trackedBrands.map((b) => `${b.brand_id}|${b.kind}|${b.name}|${b.domain ?? ''}`),
    t: wctx.topics.map((t) => `${t.id}|${t.name}`),
  });
}

/** A request narrowed by prompt tags, branding or intent (resolved to prompt ids on a miss). */
function hasPromptScope(sp: URLSearchParams): boolean {
  return ['tag_id', 'branding', 'intent'].some((k) => {
    const v = sp.get(k);
    return !!v && v !== 'all';
  });
}

/** The TTL for a view of this request. */
export function viewTtl(sp: URLSearchParams): number {
  return hasPromptScope(sp) ? SCOPED_VIEW_TTL_SECONDS : SHOPPING_VIEW_TTL_SECONDS;
}

/**
 * The ShoppingContext for an app request, from the workspace context: brands and topics come from
 * it, the merchant map from its own per-workspace cache, and only a prompt tag filter reads Postgres.
 */
export async function shoppingContextFor(
  wctx: WorkspaceContext,
  sp: URLSearchParams,
  o: { startDate: string; endDate: string },
): Promise<ShoppingContext> {
  const [merchantsById, promptIds] = await Promise.all([
    loadMerchants(wctx.admin, wctx.workspaceId),
    promptScopeFromRequest(wctx.admin, wctx.workspaceId, sp),
  ]);
  return assembleContext({
    supabase: wctx.admin,
    workspaceId: wctx.workspaceId,
    brands: wctx.trackedBrands,
    topics: wctx.topics,
    merchantsById,
    promptIds,
    startDate: o.startDate,
    endDate: o.endDate,
    platform: sp.get('model'),
    topicId: sp.get('topic_id'),
    brandName: sp.get('brand_name'),
    brandDomain: sp.get('brand_domain'),
    granularity: sp.get('granularity') ?? undefined,
  });
}

/**
 * The context for a caller that has already authorized the workspace and the plan: the public API,
 * which authorizes through its own pipeline and has no workspace context.
 */
export async function buildShoppingContext(
  supabase: Db,
  workspaceId: string,
  sp: URLSearchParams,
  o: { startDate: string; endDate: string; platform?: string | null; topicId?: string | null; brandName?: string | null; brandDomain?: string | null; granularity?: string },
): Promise<ShoppingContext> {
  const [{ data: brandRows }, { data: topicRows }, merchantsById, promptIds] = await Promise.all([
    supabase.from('workspace_brands').select('id, canonical_name, primary_domain, kind')
      .eq('workspace_id', workspaceId).eq('is_active', true).in('kind', ['own', 'competitor']),
    supabase.from('ai_topics').select('id, name').eq('workspace_id', workspaceId),
    loadMerchants(supabase, workspaceId),
    promptScopeFromRequest(supabase, workspaceId, sp),
  ]);
  return assembleContext({
    supabase,
    workspaceId,
    brands: (brandRows ?? []).map((b) => ({ brand_id: b.id, name: b.canonical_name ?? '', domain: b.primary_domain ?? null, kind: b.kind })),
    topics: (topicRows ?? []).map((t) => ({ id: t.id, name: t.name })),
    merchantsById,
    promptIds,
    ...o,
  });
}

export function assembleContext(a: {
  supabase: Db;
  workspaceId: string;
  brands: Array<{ brand_id: string; name: string; domain: string | null; kind: string }>;
  topics: Array<{ id: string; name: string }>;
  merchantsById: Map<string, MerchantInfo>;
  promptIds: string[] | undefined;
  startDate: string;
  endDate: string;
  platform?: string | null;
  topicId?: string | null;
  brandName?: string | null;
  brandDomain?: string | null;
  granularity?: string;
}): ShoppingContext {
  const brandsById = new Map<string, BrandInfo>();
  for (const b of a.brands) {
    brandsById.set(b.brand_id, { brand_id: b.brand_id, name: b.name ?? '', domain: b.domain ?? null, isPrimary: b.kind === 'own', kind: b.kind });
  }
  const topicNames = new Map<string, string>();
  for (const t of a.topics) topicNames.set(t.id, t.name);

  return {
    supabase: a.supabase,
    workspaceId: a.workspaceId,
    brandId: selectBrand(brandsById, a.brandName, a.brandDomain),
    brandsById,
    merchantsById: a.merchantsById,
    topicNames,
    startDate: a.startDate,
    endDate: a.endDate,
    platform: a.platform && a.platform !== 'all' ? a.platform : undefined,
    topicId: a.topicId || 'all',
    promptIds: a.promptIds,
    granularity: a.granularity,
  };
}

/** The selected brand -> brand_id: by domain, else by name, else the own brand. */
export function selectBrand(brandsById: Map<string, BrandInfo>, brandName?: string | null, brandDomain?: string | null): string | null {
  const wantDomain = normalizeDomain(brandDomain);
  const wantName = (brandName ?? '').trim().toLowerCase();
  for (const b of brandsById.values()) {
    const bd = normalizeDomain(b.domain);
    if (wantDomain && bd && bd === wantDomain) return b.brand_id;
    if (!wantDomain && wantName && b.name.trim().toLowerCase() === wantName) return b.brand_id;
  }
  // Never the first brand in the map: an unmatched name must not silently show a competitor's data.
  return [...brandsById.values()].find((b) => b.isPrimary)?.brand_id ?? null;
}

/**
 * The workspace's merchants (id -> name, domain, owned), cached per workspace under the 'shopping'
 * data version: new merchants appear with new shopping rows, which bump that version.
 */
async function loadMerchants(db: Db, workspaceId: string): Promise<Map<string, MerchantInfo>> {
  const rows = await withViewCache<MerchantInfo[]>({
    workspaceId,
    domain: 'shopping',
    view: 'shopping-merchants-map:v1',
    params: {},
    ttlSeconds: SHOPPING_VIEW_TTL_SECONDS,
    isEmpty: () => false,
    compute: async () => {
      const { data, error } = await db.from('workspace_merchants').select('id, canonical_name, primary_domain, is_own_merchant')
        .eq('workspace_id', workspaceId).eq('is_active', true);
      if (error) throw new Error(`Failed to load merchants: ${error.message}`);
      return (data ?? []).map((m) => ({ merchant_id: m.id, name: m.canonical_name ?? '', domain: m.primary_domain ?? null, isOwn: !!m.is_own_merchant }));
    },
  });
  return new Map(rows.map((m) => [m.merchant_id, m]));
}

/** Common pipe params from a context (workspace + dates + optional platform/topic filters). */
export function basePipeParams(ctx: ShoppingContext) {
  return {
    workspace_id: ctx.workspaceId,
    date_from: ctx.startDate,
    date_to: ctx.endDate,
    ...(ctx.platform ? { platform: ctx.platform.split(',') } : {}),
    ...(ctx.topicId && ctx.topicId !== 'all' ? { topic_id: ctx.topicId.split(',') } : {}),
    ...promptIdsParam(ctx.promptIds),
  };
}

/** Start of the window before the selected one, same length: [previousFrom, startDate). */
export function previousFrom(startDate: string, endDate: string): string {
  const day = 86_400_000;
  const s = Date.parse(`${startDate}T00:00:00Z`);
  const days = Math.round((Date.parse(`${endDate}T00:00:00Z`) - s) / day) + 1;
  return utcDay(s - days * day);
}

/** Brand display info for a brand_id, with the Unbranded / Other fallback. */
export function brandLabel(ctx: Pick<ShoppingContext, 'brandsById'>, brandId: string, fallbackName?: string | null) {
  if (brandId === UNBRANDED_ID) return { name: 'Unbranded / Other', isUnbranded: true, isOwn: false, domain: null as string | null };
  const b = ctx.brandsById.get(brandId);
  return {
    name: b?.name || fallbackName || 'Unknown',
    isUnbranded: false,
    isOwn: b?.isPrimary ?? false,
    domain: b?.domain ?? null,
  };
}
