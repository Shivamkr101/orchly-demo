/**
 * Products in AI shopping answers as records: the list the Products page shows, and one product with
 * the answers that named it. The overview is the metrics source (lib/metrics/shopping.ts).
 */
import { z } from 'zod';
import { listProducts, getProduct, listProductChats, type ProductScope } from '@/lib/shopping/products/api';
import { categorySubtree } from '@/lib/shopping/catalog/read';
import { shoppingFor } from '@/lib/shopping/op-context';
import { periodView } from '@/lib/api/params';
import { defineOp } from '../define';
import { OpError } from '../types';
import { offsetOf, offsetPage } from '../paging';
import { LIMIT, type RecordPage } from './contract';

const SORTS = ['visibility', 'win_rate', 'avg_position', 'rating', 'mentioned_price', 'catalog_price', 'name', 'appearances'] as const;

const SHOPPING_INPUT = {
  date_from: z.string().optional().describe('YYYY-MM-DD, default 30 days ago'),
  date_to: z.string().optional(),
  platform: z.string().optional(),
  topic_id: z.string().optional(),
  tag_id: z.string().optional(),
  brand_name: z.string().optional().describe('A tracked brand to report on; default your own'),
  brand_domain: z.string().optional(),
};

export const listProductsOp = defineOp({
  name: 'list_products',
  title: 'List shopping products',
  risk: 'read',
  access: 'shopping',
  description: 'Products AI shopping answers name, with visibility, win rate, position and prices; yours, competitors\' or all.',
  input: z.object({
    ...SHOPPING_INPUT,
    scope: z.enum(['all', 'catalog', 'competitors']).optional(),
    category_id: z.string().optional(),
    search: z.string().max(100).optional(),
    order_by: z.enum(SORTS).optional(),
    order_dir: z.enum(['asc', 'desc']).optional(),
    ...LIMIT,
  }),
  page: '/ai-visibility/shopping/products',
  execute: async ({ cursor, limit: rawLimit, ...input }, ctx): Promise<RecordPage> => {
    const limit = Math.min(rawLimit ?? 25, 100);
    const bound = { k: 'products', ...input };
    const offset = offsetOf(cursor, bound);
    const { period, shop } = await shoppingFor(ctx.db, ctx.workspaceId, input);
    const data = await listProducts(shop, {
      scope: (input.scope ?? 'all') as ProductScope,
      categoryIds: await categorySubtree(ctx.db, ctx.workspaceId, (input.category_id ?? '').split(',').filter(Boolean)),
      search: (input.search ?? '').trim(),
      orderBy: input.order_by ?? 'visibility',
      orderDir: input.order_dir ?? 'desc',
      limit: limit + 1,
      offset,
    });
    const { products, ...rest } = data as unknown as { products: Record<string, unknown>[] } & Record<string, unknown>;
    return { kind: 'products', period: periodView(period), ...rest, ...offsetPage(products ?? [], offset, limit, bound) };
  },
});

export const inspectProductOp = defineOp({
  name: 'inspect_product',
  title: 'Read a shopping product',
  risk: 'read',
  access: 'shopping',
  thirdPartyContent: true,
  description: 'One product: trend, related products, and the AI answers that named it.',
  input: z.object({ id: z.string().uuid().describe('product_id from the list'), ...SHOPPING_INPUT, answers_limit: z.number().int().min(1).max(50).optional() }),
  page: '/ai-visibility/shopping/products',
  execute: async ({ id, answers_limit, ...input }, ctx) => {
    const { period, shop } = await shoppingFor(ctx.db, ctx.workspaceId, input);
    const [product, answers] = await Promise.all([getProduct(shop, id), listProductChats(shop, id, answers_limit ?? 10, 0)]);
    if (!product) throw new OpError('not_found', 'No product with that id in this workspace.', undefined, 'Take the product_id from list_records (kind products).');
    return { period: periodView(period), product, answers } as Record<string, unknown>;
  },
});
