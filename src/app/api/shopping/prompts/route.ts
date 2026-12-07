// API: Shopping -> Prompts tab. Per-prompt shopping-mode rate and product totals with the prompt's text
// and labels. The tab asks for every prompt at once (limit up to 5,000) and scopes topics in the
// browser; `truncated` says when the cap cut the list. Cached whole under the 'shopping' data version.

import { route } from '@/lib/route';
import { queryPipe } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { requestDates, requireShopping, shoppingContextFor, viewParams, viewTtl, basePipeParams, UNBRANDED_ID } from '@/lib/shopping/api-context';
import { promptMetaLoader } from '@/lib/shopping/prompt-meta';

const MAX_PROMPTS = 5000;

interface ShoppingPromptsRow {
  prompt_id: string; topic_id: string;
  executions: number; shopping_executions: number; product_total: number; mode_rate: number;
  own_executions: number; visibility: number;
}

export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  await requireShopping(ws);
  const sp = req.nextUrl.searchParams;
  const dates = requestDates(sp);
  const limit = Math.min(MAX_PROMPTS, Math.max(1, Number(sp.get('limit')) || 50));
  const offset = Math.max(0, Number(sp.get('offset')) || 0);

  const body = await time('view', withViewCache({
    workspaceId,
    domain: 'shopping',
    view: 'shopping-prompts:v2',
    params: { ...viewParams(sp, ws), limit, offset },
    ttlSeconds: viewTtl(sp),
    isEmpty: (v) => v.prompts.length === 0,
    compute: async () => {
      const meta = promptMetaLoader(db, workspaceId);
      const ctx = await shoppingContextFor(ws, sp, dates);
      const rows = await queryPipe<ShoppingPromptsRow>('shopping_prompts', { ...basePipeParams(ctx), brand_id: ctx.brandId ?? UNBRANDED_ID, limit, offset });
      const byId = await meta(rows.map((r) => r.prompt_id));
      const prompts = rows.map((r) => {
        const m = byId.get(r.prompt_id);
        return {
          prompt_id: r.prompt_id,
          prompt_text: m?.prompt_text ?? '',
          tag_ids: m?.tag_ids ?? [],
          branding: m?.branding ?? null,
          intent: m?.intent ?? null,
          topic_id: r.topic_id,
          topic_name: ctx.topicNames.get(r.topic_id) || 'Untitled topic',
          executions: r.executions, shopping_executions: r.shopping_executions,
          product_total: r.product_total, mode_rate: r.mode_rate,
          own_executions: r.own_executions, visibility: r.visibility,
        };
      });
      return { prompts, truncated: rows.length >= limit };
    },
  }));
  return body;
});
