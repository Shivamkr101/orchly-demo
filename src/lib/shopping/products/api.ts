import { queryPipe } from '@/lib/tinybird/query';
import { basePipeParams, previousFrom as windowBefore, type ShoppingContext } from '../api-context';
import { promptMetaLoader } from '../prompt-meta';

/**
 * Server side of the Products table and the product page (docs/features/shopping-visibility.md).
 * Tinybird answers the numbers; Postgres adds what only it has (catalog details, prompt text).
 * The routes cache each assembled answer whole under the 'shopping' data version (catalog sync and
 * new shopping rows bump it), so the pipe reads here are not cached one by one.
 */

export type ProductScope = 'all' | 'catalog' | 'competitors';

export interface ProductListParams {
  /** 'auto': the catalog when the workspace has one, else every named product. */
  scope: ProductScope | 'auto';
  categoryIds: string[];
  search: string;
  orderBy: string;
  orderDir: 'asc' | 'desc';
  limit: number;
  offset: number;
  /** Add what surrounds each product (competing products, brands, fan-outs) and catalog links. Off for exports. */
  enrich?: boolean;
}

const ZERO = '00000000-0000-0000-0000-000000000000';

/** A numeric pipe column: analytics backends may return counts as strings. */
type Num = number | string | null | undefined;

/** A shopping_products_table / shopping_product_kpi row; the set_* and total_* columns repeat on every row. */
interface ProductTableRow {
  product_id: string; name: string; brand_id: string; brand_name?: string | null;
  is_catalog?: Num; image_url?: string | null; price_currency?: string | null;
  appearances?: Num; prev_appearances?: Num; prev_total_executions?: Num;
  carousel_rows?: Num; answer_rows?: Num;
  visibility?: Num; prev_visibility?: Num; win_rate?: Num; prev_win_rate?: Num;
  avg_position?: Num; prev_avg_position?: Num; rating?: Num; prev_rating?: Num;
  mentioned_price?: Num; prev_mentioned_price?: Num; catalog_price?: Num; catalog_price_max?: Num;
  total_rows?: Num; set_named?: Num; set_avg_visibility?: Num; set_win_rate?: Num; set_avg_position?: Num; total_executions?: Num;
}

/**
 * A shopping_product_related row: one neighbour (`kind`) of a target product. `detail` and `image_url`
 * carry kind-specific text (a merchant's buy link and price string, a source's URL, a rival's brand).
 */
interface RelatedRow {
  target: string; kind: string; key: string; label: string; detail: string; image_url: string;
  n: Num; beats?: Num; avg_pos?: Num;
}

interface ChatRow {
  execution_id: string; prompt_id: string; topic_id: string; platform: string; country: string;
  event_time: string; position: Num; source: string; mentioned_price: Num; currency: string;
  rating: Num; context: string; total_rows?: Num;
}

interface TrendRow { bucket: string; product_id: string; visibility: Num; win_rate: Num; avg_position: Num }

/** The window before the selected one, same length, for deltas. */
function previousFrom(ctx: ShoppingContext): string {
  return windowBefore(ctx.startDate, ctx.endDate);
}

function ownBrandId(ctx: ShoppingContext): string | null {
  for (const b of ctx.brandsById.values()) if (b.isPrimary) return b.brand_id;
  return null;
}

/** Pipe row -> the shape the UI reads: current values plus changes against the previous window. */
function shapeRow(r: ProductTableRow, ctx: ShoppingContext) {
  const own = ownBrandId(ctx);
  const had = Number(r.prev_appearances) > 0;
  // No answers at all in the previous window (tracking started inside it): there is nothing to compare.
  const comparable = Number(r.prev_total_executions) > 0;
  const brand = ctx.brandsById.get(r.brand_id);
  const rows = Number(r.carousel_rows) + Number(r.answer_rows);
  return {
    product_id: r.product_id,
    name: r.name,
    brand_id: r.brand_id === ZERO ? null : (r.brand_id as string),
    brand_name: (brand?.name || r.brand_name || '') as string,
    brand_domain: brand?.domain ?? null,
    is_catalog: Number(r.is_catalog) === 1,
    is_own: Number(r.is_catalog) === 1 || (!!own && r.brand_id === own),
    image_url: (r.image_url || null) as string | null,
    appearances: Number(r.appearances),
    appearances_delta: comparable ? Number(r.appearances) - Number(r.prev_appearances) : null,
    visibility: Number(r.visibility),
    visibility_delta: comparable ? round(Number(r.visibility) - Number(r.prev_visibility), 2) : null,
    win_rate: Number(r.win_rate),
    win_rate_delta: had && Number(r.appearances) > 0 ? round(Number(r.win_rate) - Number(r.prev_win_rate), 1) : null,
    avg_position: Number(r.avg_position),
    position_delta: Number(r.avg_position) > 0 && Number(r.prev_avg_position) > 0 ? round(Number(r.avg_position) - Number(r.prev_avg_position), 2) : null,
    rating: Number(r.rating),
    rating_delta: Number(r.rating) > 0 && Number(r.prev_rating) > 0 ? round(Number(r.rating) - Number(r.prev_rating), 2) : null,
    mentioned_price: Number(r.mentioned_price),
    mentioned_price_delta: Number(r.mentioned_price) > 0 && Number(r.prev_mentioned_price) > 0 ? round(Number(r.mentioned_price) - Number(r.prev_mentioned_price), 2) : null,
    price_currency: (r.price_currency || '') as string,
    catalog_price: Number(r.catalog_price),
    catalog_price_max: Number(r.catalog_price_max),
    answer_share: rows ? Math.round((100 * Number(r.answer_rows)) / rows) : 0,
    carousel_share: rows ? Math.round((100 * Number(r.carousel_rows)) / rows) : 0,
  };
}

export type ProductRow = ReturnType<typeof shapeRow> & {
  link: string | null;
  catalog_currency: string | null;
  competing_products: Array<{ id: string; name: string; image_url: string | null; n: number; beats: number }>;
  competing_brands: Array<{ id: string; name: string; domain: string | null; n: number }>;
  top_fanouts: Array<{ query: string; n: number }>;
};

function round(n: number, d: number) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function tableParams(ctx: ShoppingContext) {
  return { ...basePipeParams(ctx), prev_from: previousFrom(ctx), own_brand_id: ownBrandId(ctx) ?? ZERO };
}

/** The Products table: one page, with what surrounds each product in its answers. */
export async function listProducts(ctx: ShoppingContext, p: ProductListParams) {
  const read = (scope: ProductScope) => queryPipe<ProductTableRow>('shopping_products_table', {
    ...tableParams(ctx),
    scope,
    ...(p.categoryIds.length ? { category_id: p.categoryIds } : {}),
    ...(p.search ? { search: p.search } : {}),
    order_by: p.orderBy,
    order_dir: p.orderDir,
    limit: p.limit,
    offset: p.offset,
  });
  let scope: ProductScope = p.scope === 'auto' ? 'catalog' : p.scope;
  let rows = await read(scope);
  // No catalog (nothing in the catalog scope, unfiltered): every product the AI named instead.
  if (p.scope === 'auto' && !rows.length && !p.search && !p.categoryIds.length && p.offset === 0) {
    scope = 'all';
    rows = await read(scope);
  }
  const first = rows[0];
  const summary = {
    total: Number(first?.total_rows ?? 0),
    named: Number(first?.set_named ?? 0),
    avg_visibility: Number(first?.set_avg_visibility ?? 0),
    win_rate: Number(first?.set_win_rate ?? 0),
    avg_position: Number(first?.set_avg_position ?? 0),
    total_executions: Number(first?.total_executions ?? 0),
  };
  const shaped = rows.map((r) => shapeRow(r, ctx));
  if (p.enrich === false) {
    const products = shaped.map((r) => ({ ...r, link: null, catalog_currency: null, competing_products: [], competing_brands: [], top_fanouts: [] })) as ProductRow[];
    return { products, summary, scope };
  }
  const ids = shaped.map((r) => r.product_id);
  const named = shaped.filter((r) => r.appearances > 0).map((r) => r.product_id);

  const [related, catalog] = await Promise.all([
    named.length
      ? queryPipe<RelatedRow>('shopping_product_related', { ...basePipeParams(ctx), product_id: named, kinds: 'product,brand,fanout', per_n: 3 })
      : Promise.resolve([]),
    ids.length
      ? ctx.supabase.from('shopping_catalog_products').select('id, link, image_url, currency, brand_name').in('id', ids).then((r) => r.data ?? [])
      : Promise.resolve([]),
  ]);
  const catById = new Map(catalog.map((c) => [c.id, c]));
  const byTarget = groupRelated(related);

  const products: ProductRow[] = shaped.map((r) => {
    const c = catById.get(r.product_id);
    const rel = byTarget.get(r.product_id);
    return {
      ...r,
      brand_name: r.brand_name || c?.brand_name || '',
      image_url: c?.image_url || r.image_url,
      link: c?.link ?? null,
      catalog_currency: c?.currency ?? null,
      competing_products: (rel?.product ?? []).map((x) => ({ id: x.key, name: x.label, image_url: x.image_url || null, n: Number(x.n), beats: Number(x.beats) })),
      competing_brands: (rel?.brand ?? []).map((x) => {
        const b = ctx.brandsById.get(x.key);
        return { id: x.key, name: b?.name || x.label, domain: b?.domain ?? null, n: Number(x.n) };
      }),
      top_fanouts: (rel?.fanout ?? []).map((x) => ({ query: x.label, n: Number(x.n) })),
    };
  });
  return { products, summary, scope };
}

function groupRelated(rows: RelatedRow[]) {
  const out = new Map<string, Partial<Record<string, RelatedRow[]>>>();
  for (const r of rows) {
    if (!out.has(r.target)) out.set(r.target, {});
    const g = out.get(r.target)!;
    (g[r.kind] ??= []).push(r);
  }
  return out;
}

/**
 * Everything the product page shows, in two waves:
 *   1. the KPI strip (any scope, one pipe), related lists, the first page of answers, the catalog
 *      and seen rows, and the workspace's prompt texts, all at once;
 *   2. the trend (the product beside its top rivals, known from wave 1) and the catalog categories.
 */
export async function getProduct(ctx: ShoppingContext, productId: string) {
  const base = basePipeParams(ctx);
  const gran = ctx.granularity ? { granularity: ctx.granularity } : {};
  const prompts = promptMetaLoader(ctx.supabase, ctx.workspaceId);

  const [kpiRows, related, chats, catalogRes, seenRes] = await Promise.all([
    queryPipe<ProductTableRow>('shopping_product_kpi', { ...tableParams(ctx), product_id: productId }),
    // Top 50 of each list: bounded, one scan, and the drawer pages them 10 at a time.
    queryPipe<RelatedRow>('shopping_product_related', { ...base, product_id: [productId], per_n: 50 }),
    queryPipe<ChatRow>('shopping_product_chats', { ...base, product_id: productId, limit: 10 }),
    ctx.supabase.from('shopping_catalog_products')
      .select('id, title, brand_name, description, price, price_max, currency, link, image_url, skus, variant_count, category_ids, source, created_at')
      .eq('workspace_id', ctx.workspaceId).eq('id', productId).maybeSingle(),
    ctx.supabase.from('shopping_products')
      .select('id, display_title, brand_name, image_url, product_url, first_seen_at')
      .eq('workspace_id', ctx.workspaceId).eq('id', productId).maybeSingle(),
  ]);
  const kpiRow = kpiRows[0];
  const catalog = catalogRes.data;
  const seen = seenRes.data;
  if (!kpiRow && !catalog && !seen) return null;

  const rel = groupRelated(related).get(productId) ?? {};
  const rivals = (rel.product ?? []).slice(0, 3).map((x) => x.key);
  const [trend, categories, promptText] = await Promise.all([
    queryPipe<TrendRow>('shopping_product_trend', { ...base, ...gran, product_id: [productId, ...rivals] }),
    catalog?.category_ids?.length
      ? ctx.supabase.from('shopping_catalog_categories').select('id, name').in('id', catalog.category_ids).then((r) => r.data ?? [])
      : Promise.resolve([]),
    prompts(chats.map((c) => c.prompt_id)),
  ]);
  const kpi = kpiRow ? shapeRow(kpiRow, ctx) : null;

  const competitors = (rel.product ?? []).map((x) => ({
    id: x.key, name: x.label, brand_name: x.detail, image_url: x.image_url || null,
    n: Number(x.n), beats: Number(x.beats), avg_position: Number(x.avg_pos),
  }));

  return {
    product: {
      product_id: productId,
      name: catalog?.title ?? kpi?.name ?? seen?.display_title ?? '',
      brand_name: catalog?.brand_name ?? kpi?.brand_name ?? seen?.brand_name ?? '',
      brand_domain: kpi?.brand_domain ?? null,
      description: catalog?.description ?? null,
      image_url: catalog?.image_url ?? kpi?.image_url ?? seen?.image_url ?? null,
      link: catalog?.link ?? (seen?.product_url ? `https://${seen.product_url}` : null),
      is_catalog: !!catalog,
      is_own: kpi?.is_own ?? !!catalog,
      catalog_price: catalog?.price != null ? Number(catalog.price) : null,
      catalog_price_max: catalog?.price_max != null ? Number(catalog.price_max) : null,
      catalog_currency: catalog?.currency ?? null,
      variant_count: catalog?.variant_count ?? null,
      skus: catalog?.skus ?? [],
      categories,
      source: catalog?.source ?? null,
      first_seen_at: seen?.first_seen_at ?? catalog?.created_at ?? null,
    },
    kpi,
    trend: trend.map((t) => ({
      date: String(t.bucket), product_id: t.product_id,
      visibility: Number(t.visibility), win_rate: Number(t.win_rate), avg_position: Number(t.avg_position),
    })),
    competitors,
    brands: (rel.brand ?? []).map((x) => {
      const b = ctx.brandsById.get(x.key);
      return { id: x.key, name: b?.name || x.label, domain: b?.domain ?? null, n: Number(x.n), beats: Number(x.beats) };
    }),
    fanouts: (rel.fanout ?? []).map((x) => ({ query: x.label, n: Number(x.n) })),
    sources: (rel.source ?? []).map((x) => ({ domain: x.key, url: x.detail, n: Number(x.n) })),
    merchants: (rel.merchant ?? []).map((x) => {
      const m = ctx.merchantsById.get(x.key);
      return { id: x.key, name: m?.name || x.label, domain: m?.domain ?? null, buy_link: x.detail || null, price_string: x.image_url || null, n: Number(x.n) };
    }),
    chats: shapeChats(ctx, chats, promptText),
  };
}

function shapeChats(ctx: ShoppingContext, chats: ChatRow[], meta: Map<string, { prompt_text: string }>) {
  return {
    total: Number(chats[0]?.total_rows ?? 0),
    rows: chats.map((c) => ({
      execution_id: c.execution_id, prompt_id: c.prompt_id, prompt_text: meta.get(c.prompt_id)?.prompt_text ?? '',
      topic_name: ctx.topicNames.get(c.topic_id) ?? null, platform: c.platform, country: c.country,
      event_time: c.event_time, position: Number(c.position), source: c.source,
      mentioned_price: Number(c.mentioned_price), currency: c.currency, rating: Number(c.rating), context: c.context,
    })),
  };
}

/** Answers that named the product, one page at a time (the page's "Chats" list). */
export async function listProductChats(ctx: ShoppingContext, productId: string, limit: number, offset: number) {
  const prompts = promptMetaLoader(ctx.supabase, ctx.workspaceId);
  const chats = await queryPipe<ChatRow>('shopping_product_chats', { ...basePipeParams(ctx), product_id: productId, limit, offset });
  return shapeChats(ctx, chats, await prompts(chats.map((c) => c.prompt_id)));
}
