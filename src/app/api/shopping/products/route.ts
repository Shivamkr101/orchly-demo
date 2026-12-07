// Shopping Products table: one page of products with visibility, win rate, position, prices and
// neighbours, paged, sorted and filtered server-side (src/lib/shopping/products/api.ts).
// scope=auto is the catalog when there is one, else all; export=1 is every row (up to 5,000) without
// the neighbour columns. Cached whole under the 'shopping' data version.

import { route } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { requestDates, requireShopping, shoppingContextFor, viewParams, viewTtl } from '@/lib/shopping/api-context';
import { listProducts, type ProductScope } from '@/lib/shopping/products/api';
import { categorySubtree } from '@/lib/shopping/catalog/read';

const SORTS = new Set(['visibility', 'win_rate', 'avg_position', 'rating', 'mentioned_price', 'catalog_price', 'name', 'appearances']);
const SCOPES = new Set<ProductScope | 'auto'>(['auto', 'all', 'catalog', 'competitors']);
const EXPORT_LIMIT = 5000;

export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  await requireShopping(ws);
  const sp = req.nextUrl.searchParams;
  const dates = requestDates(sp);

  const isExport = sp.get('export') === '1';
  const q = {
    scope: (SCOPES.has(sp.get('scope') as ProductScope) ? sp.get('scope') : 'all') as ProductScope | 'auto',
    orderBy: SORTS.has(sp.get('order_by') ?? '') ? sp.get('order_by')! : 'visibility',
    orderDir: (sp.get('order_dir') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc',
    categories: [...new Set((sp.get('category_id') ?? '').split(',').filter(Boolean))].sort(),
    search: (sp.get('search') ?? '').trim().slice(0, 100),
    limit: isExport ? EXPORT_LIMIT : Math.min(100, Math.max(1, Number(sp.get('limit') ?? 25))),
    offset: isExport ? 0 : Math.max(0, Number(sp.get('offset') ?? 0)),
  };

  const data = await time('view', withViewCache({
    workspaceId,
    domain: 'shopping',
    view: 'shopping-products:v2',
    params: { ...viewParams(sp, ws), ...q, categories: q.categories.join(','), export: isExport ? 1 : 0 },
    ttlSeconds: viewTtl(sp),
    isEmpty: (v) => v.products.length === 0,
    compute: async () => {
      const [ctx, categoryIds] = await Promise.all([
        shoppingContextFor(ws, sp, dates),
        categorySubtree(db, workspaceId, q.categories),
      ]);
      return listProducts(ctx, {
        scope: q.scope, categoryIds, search: q.search, orderBy: q.orderBy, orderDir: q.orderDir,
        limit: q.limit, offset: q.offset, enrich: !isExport,
      });
    },
  }));
  return data;
});
