/** The executions that ran one normalized fan-out query, with their citation URLs. */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { route, RouteError } from '@/lib/route';
import { promptTexts, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

interface FanoutDetailRow {
  execution_id: string; prompt_id: string; model: string; executed_at: string; citation_urls: string[] | null;
}

export const GET = route({ cache: true }, async ({ req, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const queryNormalized = sp.get('query_normalized');
  const startDate = sp.get('start_date');
  const endDate = sp.get('end_date');
  const model = sp.get('model');
  const limit = Math.min(parseInt(sp.get('limit') || '50'), 200);

  if (!queryNormalized) throw new RouteError(400, 'query_normalized is required');
  if (!startDate || !endDate) throw new RouteError(400, 'start_date and end_date are required');

  const params: PipeParams = { workspace_id: workspaceId, query_normalized: queryNormalized, date_from: startDate.split('T')[0], date_to: endDate.split('T')[0], limit };
  if (filterValue(model)) params.platform = model;

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-fanout-details:v2',
    params: { ...params, workspace_id: undefined },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.executions.length,
    compute: async () => {
      const rows = await queryPipe<FanoutDetailRow>('fanout_query_details', params);
      const ptext = await promptTexts(db, workspaceId, rows.map((r) => r.prompt_id));
      const executions = rows.map((r) => ({
        execution_id: r.execution_id, prompt_id: r.prompt_id, prompt_text: ptext.get(r.prompt_id) || '',
        model: r.model, executed_at: r.executed_at, citation_urls: r.citation_urls || null,
      }));
      return { query_normalized: queryNormalized, executions, total: executions.length };
    },
  }));
});
