import { z } from 'zod';
import type { Db } from '@/lib/supabase/db';
import { withViewCache } from '@/lib/cache/redis-cache';

export interface CategoryNode {
  id: string;
  name: string;
  path: string;
  parent_id: string | null;
  count: number;           // distinct active products in this category or below it
}

export interface CatalogImportStatus {
  id: string;
  source: string;
  input: string | null;
  status: 'running' | 'matching' | 'done' | 'failed';
  stats: Record<string, unknown>;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface CatalogOverview {
  productCount: number;
  categories: CategoryNode[];
  uncategorized: number;
  lastImport: CatalogImportStatus | null;
}

type CatalogCounts = Omit<CatalogOverview, 'lastImport'>;

/** shopping_catalog_overview's JSON result. Counts may arrive as strings; they are coerced below. */
const overviewJson = z.object({
  productCount: z.unknown(),
  uncategorized: z.unknown(),
  categories: z.array(z.object({
    id: z.string(), name: z.string(), path: z.string(), parent_id: z.string().nullish().transform((v) => v ?? null), count: z.coerce.number(),
  })).nullish(),
});

/**
 * The catalog rail: categories with subtree counts, and the latest import. The counts are one SQL
 * call (shopping_catalog_overview) cached under the 'shopping' data version, which catalog writes
 * and syncs bump; the latest import is read fresh every time, since the progress view polls it.
 */
export async function catalogOverview(db: Db, workspaceId: string): Promise<CatalogOverview> {
  const [imp, counts] = await Promise.all([
    db.from('shopping_catalog_imports').select('id, source, input, status, stats, error, created_at, finished_at')
      .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(1),
    catalogCounts(db, workspaceId),
  ]);
  return { ...counts, lastImport: ((imp.data ?? [])[0] as CatalogImportStatus) ?? null };
}

function catalogCounts(db: Db, workspaceId: string): Promise<CatalogCounts> {
  return withViewCache<CatalogCounts>({
    workspaceId,
    domain: 'shopping',
    view: 'shopping-catalog-counts:v1',
    params: {},
    ttlSeconds: 60 * 60,
    isEmpty: (v) => v.productCount === 0,
    compute: () => readCounts(db, workspaceId),
  });
}

async function readCounts(db: Db, workspaceId: string): Promise<CatalogCounts> {
  const { data, error } = await db.rpc('shopping_catalog_overview', { p_workspace_id: workspaceId });
  if (error) throw new Error(error.message);
  const d = overviewJson.parse(data);
  return { productCount: Number(d.productCount) || 0, uncategorized: Number(d.uncategorized) || 0, categories: sortByPath(d.categories ?? []) };
}

const sortByPath = (c: CategoryNode[]) => [...c].sort((a, b) => a.path.localeCompare(b.path));

/**
 * A category and every category below it: filtering by "Protein" includes "Protein > Whey". Read from
 * the cached rail: a category with no products below it would add nothing to the filter.
 */
export async function categorySubtree(db: Db, workspaceId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { categories } = await catalogCounts(db, workspaceId);
  const children = new Map<string, string[]>();
  for (const c of categories) {
    if (!c.parent_id) continue;
    if (!children.has(c.parent_id)) children.set(c.parent_id, []);
    children.get(c.parent_id)!.push(c.id);
  }
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return [...out];
}
