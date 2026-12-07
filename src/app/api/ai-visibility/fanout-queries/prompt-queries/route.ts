/** Every fan-out query one prompt produced. */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { route, RouteError } from '@/lib/route';
import { brandByDomain, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

type Numeric = number | string | null;

interface PromptQueryRow {
  query_normalized: string; query_text: string; times_used: Numeric; models: string[] | null; visibility_score: Numeric;
}

export const GET = route({ cache: true }, async ({ req, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const promptId = sp.get('prompt_id');
  const startDate = sp.get('start_date');
  const endDate = sp.get('end_date');
  const model = sp.get('model');

  if (!promptId) throw new RouteError(400, 'prompt_id is required');
  if (!startDate || !endDate) throw new RouteError(400, 'start_date and end_date are required');

  const params: PipeParams = { workspace_id: workspaceId, prompt_id: promptId, date_from: startDate.split('T')[0], date_to: endDate.split('T')[0] };
  if (filterValue(model)) params.platform = model;
  // Viewing as another brand; without brand_id the pipe counts the own brand.
  const simulated = brandByDomain(ws, sp.get('brand_domain'));
  if (simulated) params.brand_id = simulated.id;

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-fanout-prompt-queries:v2',
    params: { ...params, workspace_id: undefined },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.queries.length,
    compute: async () => {
      const rows = await queryPipe<PromptQueryRow>('fanout_prompt_queries', params);
      const queries = rows.map((r) => ({
        query_normalized: r.query_normalized, query_text: r.query_text,
        times_used: Number(r.times_used), models: r.models || [], visibility_score: Number(r.visibility_score),
      }));
      return { prompt_id: promptId, queries, total: queries.length };
    },
  }));
});
