import type { Db } from '@/lib/supabase/db';
import { fetchAllPages } from '@/lib/supabase/fetch-all';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import { analyticsWritable, ingest } from '@/lib/analytics/write';
import { queryPipe } from '@/lib/tinybird/query';
import type { ProductDimRow } from '@/lib/tinybird/events';
import { bumpDataVersion } from '@/lib/cache/redis-cache';
import { ProductMatcher, type CatalogRow, type MatchResult } from '../products/matcher';

/**
 * Re-derive every product identity for a workspace and mirror it to Tinybird
 * (docs/features/shopping-visibility.md). Runs after a catalog import or edit, and is safe to re-run.
 *
 *   1. Walk the seen products oldest first, matching each against the catalog, then against the
 *      seen products before it (so clusters always point at an older root and never form a cycle).
 *   2. Diff against shopping_product_matches: upsert what changed, delete what no longer matches.
 *   3. Write dim_shopping_products: a self row for every catalog product (so unnamed ones still list),
 *      a row per match, and a retraction for every live row Postgres no longer backs. The live rows are
 *      read back from Tinybird, so the dimension heals itself whatever removed the Postgres side.
 *
 * Because the analytics read identity through that dimension, this re-attributes all history.
 */

const ZERO = '00000000-0000-0000-0000-000000000000';

export interface SyncStats {
  seen: number;
  matched_catalog: number;
  clustered: number;
  catalog_products: number;
  changed: number;
}

export async function syncProductIdentity(db: Db, workspaceId: string): Promise<SyncStats> {
  const [catalog, seen, existing, own] = await Promise.all([
    all<CatalogRow & { price: number | null; price_max: number | null; currency: string | null; category_ids: string[]; is_active: boolean }>(
      (a, b) => db.from('shopping_catalog_products')
        .select('id, brand_id, brand_name, title, url_key, skus, price, price_max, currency, category_ids, is_active')
        .eq('workspace_id', workspaceId).order('id').range(a, b)),
    all<{ id: string; brand_id: string | null; brand_name: string | null; display_title: string; product_url: string | null }>(
      (a, b) => db.from('shopping_products')
        .select('id, brand_id, brand_name, display_title, product_url')
        .eq('workspace_id', workspaceId).order('first_seen_at').order('id').range(a, b)),
    all<{ product_id: string; canonical_id: string; is_catalog: boolean; method: string }>(
      (a, b) => db.from('shopping_product_matches')
        .select('product_id, canonical_id, is_catalog, method')
        .eq('workspace_id', workspaceId).order('product_id').range(a, b)),
    db.from('workspace_brands').select('id').eq('workspace_id', workspaceId).eq('kind', 'own').eq('is_active', true).limit(1),
  ]);
  const ownBrandId = ((own.data ?? []) as Array<{ id: string }>)[0]?.id ?? null;
  const active = catalog.filter((c) => c.is_active);

  const matcher = new ProductMatcher(ownBrandId);
  matcher.addCatalog(active);

  // Manual decisions are the user's; keep them as they are.
  const manual = new Map(existing.filter((e) => e.method === 'manual').map((e) => [e.product_id, e]));
  const next = new Map<string, MatchResult>();
  for (const s of seen) {
    const m = manual.get(s.id);
    const r: MatchResult | null = m
      ? { canonicalId: m.canonical_id, isCatalog: m.is_catalog, method: 'cluster', score: 1 }
      : matcher.resolve({
        seenId: s.id, brandId: s.brand_id, brandName: s.brand_name, name: s.display_title,
        link: s.product_url ? `https://${s.product_url}` : null,
      });
    if (r) {
      next.set(s.id, r);
      matcher.setCanonical(s.id, r.canonicalId, r.isCatalog);
    }
    matcher.addSeen(s.id, s.brand_id, s.brand_name, s.display_title);
  }

  // Postgres diff
  const before = new Map(existing.map((e) => [e.product_id, e]));
  const upserts = [...next.entries()]
    .filter(([id, r]) => !manual.has(id) && (before.get(id)?.canonical_id !== r.canonicalId || before.get(id)?.is_catalog !== r.isCatalog))
    .map(([id, r]) => ({
      workspace_id: workspaceId, product_id: id, canonical_id: r.canonicalId, is_catalog: r.isCatalog,
      method: r.method, score: r.score, updated_at: new Date().toISOString(),
    }));
  const removed = existing.filter((e) => !next.has(e.product_id)).map((e) => e.product_id);
  for (let k = 0; k < upserts.length; k += 500) {
    const { error } = await db.from('shopping_product_matches').upsert(upserts.slice(k, k + 500), { onConflict: 'workspace_id,product_id' });
    if (error) throw new Error(`matches: ${error.message}`);
  }
  for (let k = 0; k < removed.length; k += 200) {
    const { error } = await db.from('shopping_product_matches').delete()
      .eq('workspace_id', workspaceId).in('product_id', removed.slice(k, k + 200));
    if (error) throw new Error(`matches delete: ${error.message}`);
  }

  // Tinybird dimension (full rewrite for the workspace; latest version wins)
  const version = Date.now();
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const rows: ProductDimRow[] = [];
  for (const c of catalog) rows.push(catalogDimRow(workspaceId, c, version));
  for (const [id, r] of next) rows.push(matchDimRow(workspaceId, id, r, byId.get(r.canonicalId), version));
  const backed = new Set(rows.map((r) => r.product_id));
  for (const id of new Set([...removed, ...(await liveDimIds(workspaceId))])) {
    if (!backed.has(id)) rows.push({ ...emptyDim(workspaceId, id, version), is_deleted: 1 });
  }
  if (analyticsWritable()) {
    await ingest('dim_shopping_products', rows);
    await bumpDataVersion(workspaceId, 'shopping');
  }

  return {
    seen: seen.length,
    matched_catalog: [...next.values()].filter((r) => r.isCatalog).length,
    clustered: [...next.values()].filter((r) => !r.isCatalog).length,
    catalog_products: active.length,
    changed: upserts.length + removed.length,
  };
}

type CatalogDimSource = { id: string; title: string; brand_id: string | null; category_ids: string[]; price: number | null; price_max: number | null; currency: string | null; is_active: boolean };

function catalogDimRow(workspaceId: string, c: CatalogDimSource, version: number): ProductDimRow {
  return {
    workspace_id: workspaceId,
    product_id: c.id,
    canonical_id: c.id,
    is_catalog: 1,
    title: c.title,
    brand_id: c.brand_id ?? ZERO,
    category_ids: c.category_ids ?? [],
    catalog_price: Number(c.price ?? 0),
    catalog_price_max: Number(c.price_max ?? c.price ?? 0),
    currency: c.currency ?? '',
    is_deleted: c.is_active ? 0 : 1,
    version,
  };
}

/** A match row. Catalog matches carry the catalog product's title and categories for filtering. */
export function matchDimRow(workspaceId: string, seenId: string, r: MatchResult, c: CatalogDimSource | undefined, version: number): ProductDimRow {
  return {
    ...emptyDim(workspaceId, seenId, version),
    canonical_id: r.canonicalId,
    is_catalog: r.isCatalog ? 1 : 0,
    title: r.isCatalog && c ? c.title : '',
    brand_id: r.isCatalog && c?.brand_id ? c.brand_id : ZERO,
    category_ids: r.isCatalog && c ? c.category_ids ?? [] : [],
  };
}

function emptyDim(workspaceId: string, productId: string, version: number): ProductDimRow {
  return {
    workspace_id: workspaceId, product_id: productId, canonical_id: ZERO, is_catalog: 0, title: '',
    brand_id: ZERO, category_ids: [], catalog_price: 0, catalog_price_max: 0, currency: '', is_deleted: 0, version,
  };
}

/**
 * product_ids the workspace's dimension currently serves (latest version, not retracted), via the
 * shopping_dim_live_ids endpoint and the read token. Healing is best effort: if the read fails the
 * sync still writes the catalog, it just cannot retract rows it does not know about this time.
 */
async function liveDimIds(workspaceId: string): Promise<string[]> {
  try {
    const rows = await queryPipe<{ id: string }>('shopping_dim_live_ids', { workspace_id: workspaceId });
    return rows.map((r) => r.id);
  } catch (err) {
    log.warn('shopping live dim ids unavailable, skipping retraction heal', { workspace_id: workspaceId, error: errorMessage(err) });
    return [];
  }
}

/** Every row, uncapped: identity must cover the whole workspace, however large. */
function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  return fetchAllPages(q, { maxRows: Number.POSITIVE_INFINITY });
}

