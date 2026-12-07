import type { Db } from '@/lib/supabase/db';
import { getBrandResolver } from '@/lib/brand-identity/resolver';
import { urlKey } from '../products/tokens';
import { bumpDataVersion } from '@/lib/cache/redis-cache';
import type { CatalogItem, ParsedCatalog } from './parse';

export type CatalogSource = 'shopify' | 'csv' | 'google_merchant';

export interface ImportStats {
  products: number;
  categories: number;
  removed: number;
  brands: number;
  warnings: string[];
}

const BATCH = 500;

/**
 * Write a parsed catalog: brands through the shared resolver (so "ESN" in the catalog is the same
 * brand_id as "ESN" in AI answers), the category tree, then products upserted on
 * (workspace, source, external_key). Products of the same source missing from this import are
 * deactivated, so re-fetching a store keeps the catalog in step with it.
 */
export async function writeCatalog(
  db: Db,
  workspaceId: string,
  source: CatalogSource,
  parsed: ParsedCatalog,
): Promise<ImportStats> {
  const startedAt = new Date().toISOString();
  const items = parsed.items.filter((i) => i.title);

  // Brands
  const resolver = await getBrandResolver(db, workspaceId);
  const brandIds = new Map<string, string | null>();
  for (const name of new Set(items.map((i) => i.brand).filter(Boolean))) {
    const r = await resolver.resolve(name, null);
    brandIds.set(name, r?.brandId ?? null);
  }

  // Categories (every prefix of every path)
  const paths = new Set<string>();
  for (const i of items) for (const p of i.categories) {
    const parts = p.split(' > ');
    for (let k = 1; k <= parts.length; k++) paths.add(parts.slice(0, k).join(' > '));
  }
  // One upsert per tree level (parents must exist before their children), not one per category.
  const idByPath = await loadCategoryIds(db, workspaceId);
  const levels = new Map<number, string[]>();
  for (const path of paths) {
    if (idByPath.has(path)) continue;
    const d = path.split(' > ').length;
    if (!levels.has(d)) levels.set(d, []);
    levels.get(d)!.push(path);
  }
  for (const d of [...levels.keys()].sort((a, b) => a - b)) {
    const rows = levels.get(d)!.map((path) => {
      const parts = path.split(' > ');
      return {
        workspace_id: workspaceId, path, name: parts[parts.length - 1],
        parent_id: parts.length > 1 ? idByPath.get(parts.slice(0, -1).join(' > ')) ?? null : null,
      };
    });
    const { data, error } = await db.from('shopping_catalog_categories')
      .upsert(rows, { onConflict: 'workspace_id,path' }).select('id, path');
    if (error) throw new Error(`categories: ${error.message}`);
    for (const c of (data ?? []) as Array<{ id: string; path: string }>) idByPath.set(c.path, c.id);
  }

  // Products
  const rows = items.map((i: CatalogItem) => ({
    workspace_id: workspaceId,
    source,
    external_key: i.externalKey.slice(0, 500),
    brand_id: brandIds.get(i.brand) ?? null,
    brand_name: i.brand || null,
    title: i.title.slice(0, 500),
    description: i.description ?? null,
    price: i.price ?? null,
    price_max: i.priceMax ?? i.price ?? null,
    currency: i.currency ?? parsed.currency ?? null,
    link: i.link ?? null,
    url_key: urlKey(i.link),
    image_url: i.imageUrl ?? null,
    skus: i.skus.slice(0, 50),
    variant_count: i.variantCount,
    category_ids: [...new Set(i.categories.map((p) => idByPath.get(p)).filter(Boolean))] as string[],
    is_active: true,
    updated_at: new Date().toISOString(),
  }));
  for (let k = 0; k < rows.length; k += BATCH) {
    const { error } = await db.from('shopping_catalog_products')
      .upsert(rows.slice(k, k + BATCH), { onConflict: 'workspace_id,source,external_key' });
    if (error) throw new Error(`products: ${error.message}`);
  }

  // Products this source no longer lists
  const { data: gone, error: goneErr } = await db.from('shopping_catalog_products')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('workspace_id', workspaceId).eq('source', source).eq('is_active', true).lt('updated_at', startedAt)
    .select('id');
  if (goneErr) throw new Error(`deactivate: ${goneErr.message}`);

  // The category rail's counts are cached under the 'shopping' data version.
  await bumpDataVersion(workspaceId, 'shopping');

  return {
    products: rows.length,
    categories: paths.size,
    removed: (gone ?? []).length,
    brands: brandIds.size,
    warnings: parsed.warnings,
  };
}

async function loadCategoryIds(db: Db, workspaceId: string) {
  const { data } = await db.from('shopping_catalog_categories').select('id, path').eq('workspace_id', workspaceId).limit(10000);
  return new Map(((data ?? []) as Array<{ id: string; path: string }>).map((c) => [c.path, c.id]));
}
