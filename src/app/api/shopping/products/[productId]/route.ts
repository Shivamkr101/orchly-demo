// API: one product's page. ?part=chats pages the answers that named it (offset, limit).
// Cached whole under the 'shopping' data version.

import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { requestDates, requireShopping, shoppingContextFor, viewParams, viewTtl } from '@/lib/shopping/api-context';
import { getProduct, listProductChats } from '@/lib/shopping/products/api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET = route({
  cache: true, params: z.object({ productId: z.string() }),
}, async ({ req, params, ws, time }) => {
  if (!UUID.test(params.productId)) throw new RouteError(404, 'Not found');
  await requireShopping(ws);
  const sp = req.nextUrl.searchParams;
  const dates = requestDates(sp);
  const id = params.productId.toLowerCase();

  if (sp.get('part') === 'chats') {
    const limit = Math.min(50, Math.max(1, Number(sp.get('limit') ?? 10)));
    const offset = Math.max(0, Number(sp.get('offset') ?? 0));
    return time('view', withViewCache({
      workspaceId: ws.workspaceId,
      domain: 'shopping',
      view: 'shopping-product-chats:v1',
      params: { ...viewParams(sp, ws), id, limit, offset },
      ttlSeconds: viewTtl(sp),
      isEmpty: (v) => v.rows.length === 0,
      compute: async () => listProductChats(await shoppingContextFor(ws, sp, dates), id, limit, offset),
    }));
  }

  const data = await time('view', withViewCache({
    workspaceId: ws.workspaceId,
    domain: 'shopping',
    view: 'shopping-product:v2',
    params: { ...viewParams(sp, ws, ['granularity']), id },
    ttlSeconds: viewTtl(sp),
    isEmpty: (v) => v === null,
    compute: async () => getProduct(await shoppingContextFor(ws, sp, dates), id),
  }));
  if (!data) throw new RouteError(404, 'Not found');
  return data;
});
