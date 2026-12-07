/** The Query Fanouts table: fan-out queries grouped by query (default) or by prompt (group_by=prompt). */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { route, RouteError } from '@/lib/route';
import { brandByDomain, promptTexts, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

type Numeric = number | string | null;

interface PromptFanout {
  prompt_id: string; prompt_text: string; fanout_query_count: number; times_shown: number;
  models: string[]; top_queries: string[];
}
interface QueryFanout {
  query_normalized: string; query_text: string; times_used: number; prompt_count: number;
  models: string[]; primary_brand_mentions: number; visibility_score: number;
}
type FanoutBody =
  | { group_by: 'prompt'; data: PromptFanout[]; total: number }
  | { group_by: 'query'; data: QueryFanout[]; total: number };

interface FanoutByPromptRow {
  prompt_id: string; fanout_query_count: Numeric; times_shown: Numeric; models: string[] | null; top_queries: string[] | null;
}
interface FanoutByQueryRow {
  query_normalized: string; query_text: string; times_used: Numeric; prompt_count: Numeric;
  models: string[] | null; primary_brand_mentions: Numeric; visibility_score: Numeric;
}

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const model = sp.get('model');
  const groupBy = sp.get('group_by') === 'prompt' ? 'prompt' : 'query';
  const startDate = sp.get('start_date');
  const endDate = sp.get('end_date');
  const limit = Math.min(parseInt(sp.get('limit') || '200'), 500);

  if (!startDate || !endDate) throw new RouteError(400, 'start_date and end_date are required');

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  const params: PipeParams = { workspace_id: workspaceId, date_from: startDate.split('T')[0], date_to: endDate.split('T')[0], limit };
  if (filterValue(topicId)) params.topic_id = topicId;
  if (filterValue(model)) params.platform = model;
  Object.assign(params, promptIdsParam(promptIds));
  // Viewing as another brand: the visibility metric counts that brand. Without brand_id the pipe
  // counts the own brand.
  const simulated = brandByDomain(ws, sp.get('brand_domain'));
  if (simulated) params.brand_id = simulated.id;

  return time('view', withViewCache<FanoutBody>({
    workspaceId,
    domain: 'visibility',
    view: `ai-fanout-queries:${groupBy}:v2`,
    params: { ...params, workspace_id: undefined },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.data.length,
    compute: async () => {
      if (groupBy === 'prompt') {
        const rows = await queryPipe<FanoutByPromptRow>('fanout_by_prompt', params);
        const ptext = await promptTexts(db, workspaceId, rows.map((r) => r.prompt_id));
        const data = rows.map((r) => ({
          prompt_id: r.prompt_id, prompt_text: ptext.get(r.prompt_id) || '',
          fanout_query_count: Number(r.fanout_query_count), times_shown: Number(r.times_shown),
          models: r.models || [], top_queries: r.top_queries || [],
        }));
        return { group_by: 'prompt', data, total: data.length };
      }
      const rows = await queryPipe<FanoutByQueryRow>('fanout_by_query', params);
      const data = rows.map((r) => ({
        query_normalized: r.query_normalized, query_text: r.query_text,
        times_used: Number(r.times_used), prompt_count: Number(r.prompt_count),
        models: r.models || [], primary_brand_mentions: Number(r.primary_brand_mentions),
        visibility_score: Number(r.visibility_score),
      }));
      return { group_by: 'query', data, total: data.length };
    },
  }));
});
