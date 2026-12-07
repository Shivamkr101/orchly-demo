# Shopping Visibility

Shows which products AI assistants name and show in shopping carousels for the customer's prompts: which brands and merchants win, each product's visibility and rank, the prices AI quotes, and how named products map to the customer's own catalog. It rides on the same prompt executions as AI Visibility; nothing extra is scraped.

## Where it lives

- UI: `/[workspaceSlug]/shopping` and `/[workspaceSlug]/shopping/[tab]`. Tabs (`src/lib/shopping/view.ts`): brands, merchants, products, prompts. Components in `src/components/shopping/`.
- API: `/api/shopping/analytics`, `/api/shopping/brand-rankings`, `/api/shopping/products`, `/api/shopping/products/[productId]`, `/api/shopping/prompts`, `/api/shopping/catalog`, `/api/shopping/catalog/import`.
- Libraries: `src/lib/shopping/` (normalize, store, mentions, identity, merchant resolver, catalog, products matcher, analytics).
- Jobs: `src/inngest/shopping-catalog.ts`.
- Entitlement: feature key `shopping` in `src/lib/entitlements/features.ts` (minimum tier `pro`).

## How it works

1. **Source.** Every prompt execution (see `docs/features/ai-visibility.md`) can carry two product signals:
   - Carousel cards returned by Bright Data (`shopping` array), normalized by `normalizeBrightdataShopping` (`src/lib/shopping/normalize.ts`).
   - Products named in the answer text, extracted by the grounded detector. Extraction runs only when `workspaceCanAccess(..., 'shopping')` allows it, because it costs output tokens.
2. **Carousel store.** `storeShopping` (`src/lib/shopping/store.ts`): attributes each card to a brand (longest known brand-name prefix of the title, else a conservative leading-token guess resolved as a discovered brand, else "Unbranded"), resolves the merchant (`merchant-resolver.ts`, `workspace_merchants` + aliases), builds a deterministic product id (`identity.ts`: normalized title, SKU token, product URL), writes drill-down rows to `ai_shopping_results`, and appends `events_shopping_products` and `events_shopping_merchants` to Tinybird.
3. **Product mentions.** `storeProductMentions` (`src/lib/shopping/mentions.ts`) merges named products with cards (same brand and most words means one row with source `both`), ranks them (answer order first, then carousel-only cards), upserts the seen registry `shopping_products`, and publishes one `events_product_mentions` row per product per answer.
4. **Non-throwing.** Both run after the execution is stored and never propagate errors, because a retry would re-buy the scrape.
5. **Catalog import** (optional). `/api/shopping/catalog/import`:
   - Shopify: POST `{ source: 'shopify', domain }` creates a `shopping_catalog_imports` row and sends `shopping/catalog.import`; the job reads the store's public `/products.json`.
   - CSV (Orchly/Peec columns) or Google Merchant feed: parsed and written in the route.
   - `writeCatalog` (`src/lib/shopping/catalog/import.ts`) resolves brands through the shared brand resolver, writes `shopping_catalog_categories`, upserts `shopping_catalog_products` on (workspace, source, external key) and deactivates products missing from a re-import.
6. **Identity sync.** `shopping/catalog.sync` runs `syncProductIdentity` (`src/lib/shopping/catalog/sync.ts`): matches every seen product to the catalog (by URL, then IDF token overlap within the brand with a runner-up margin, `src/lib/shopping/products/matcher.ts`) or to an older seen product of the same brand; diffs into `shopping_product_matches`; mirrors to Tinybird `dim_shopping_products` (with retractions for rows Postgres no longer backs). Analytics read identity through that dimension, so a re-match re-attributes all history.
7. **Read.** Routes read the shopping endpoints (`shopping_brand_overview`, `shopping_brand_rankings`, `shopping_brand_series`, `shopping_products_table`, `shopping_prompts` and others) over the shopping rollups, cached under the `shopping` data version, which moves whenever AI visibility data lands.

## Data

- `ai_shopping_results`: per-execution carousel card drill-down.
- `shopping_products`: seen-product registry (one row per distinct product the AI named or showed).
- `shopping_product_matches`: product to canonical product (catalog or seen root), with `method` and `score`.
- `shopping_catalog_products`, `shopping_catalog_categories`, `shopping_catalog_imports`: the customer's catalog and import log.
- `workspace_merchants`, `workspace_merchant_aliases`: merchant identity (like brands).
- `shopping_catalog_overview(p_workspace_id)`: catalog summary RPC.
- Tinybird raw: `events_shopping_products`, `events_shopping_merchants` (TTL 180 days), `events_product_mentions` (TTL 400 days).
- Tinybird dimension: `dim_shopping_products` (ReplacingMergeTree, read with FINAL); live ids via `shopping_dim_live_ids`.
- Tinybird rollups: `rollup_product_daily`, `rollup_shopping_brand_daily`, `rollup_shopping_merchant_daily`, `rollup_shopping_signals_daily` (from `mv_product_daily`, `mv_shopping_brand_daily`, `mv_shopping_merchant_daily`, `mv_shopping_signals_daily`), plus `scoped_*` twins for prompt filters.

## Background jobs

| Inngest id | Trigger | Concurrency |
|---|---|---|
| `shopping-catalog-import` | `shopping/catalog.import` | 5 global, 1 per workspace, 2 retries |
| `shopping-catalog-sync` | `shopping/catalog.sync` | 5 global, 1 per workspace, debounce 10s per workspace |

## External services / models

Bright Data (carousel cards come with the AI answer), `EXTRACTION_MODEL` through the AI Gateway (named products), Shopify public storefront JSON (no auth).

## Things to check

```sql
-- Seen products and matches per workspace (matches stay small until a catalog is imported)
select workspace_id, count(*) from shopping_products group by 1 order by 2 desc limit 10;
select workspace_id, is_catalog, count(*) from shopping_product_matches group by 1,2;
-- Imports stuck in 'matching' mean shopping-catalog-sync did not close them
select status, count(*) from shopping_catalog_imports group by 1;
-- Carousels landing recently
select count(*) from ai_shopping_results where created_at > now() - interval '7 days';
```

## Gotchas and decisions

- Brand identity is shared with AI Visibility (`BrandResolver`), so a product's brand is the same `brand_id` as the text mention.
- Product identity is deterministic (no embeddings); `shopping_products.title_embedding` exists for a later phase.
- `dim_shopping_products` must be read with FINAL; stale rows are retracted, not deleted.
- The registry is a batched upsert in `mentions.ts`; there is no per-product upsert RPC.
- Merchants and products are only as good as the carousel data: engines without carousels contribute named products only.

## Key files

- `src/lib/shopping/store.ts`, `src/lib/shopping/mentions.ts`, `src/lib/shopping/identity.ts`, `src/lib/shopping/normalize.ts`
- `src/lib/shopping/catalog/parse.ts`, `src/lib/shopping/catalog/import.ts`, `src/lib/shopping/catalog/sync.ts`
- `src/lib/shopping/products/matcher.ts`, `src/lib/shopping/analytics.ts`
- `src/inngest/shopping-catalog.ts`, `src/app/api/shopping/catalog/import/route.ts`
