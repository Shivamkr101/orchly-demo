/**
 * Header cards and trend for the Query Fanouts tab. Fan-out data records what the model searched for,
 * not who was mentioned, so there is no brand parameter. One pipe returns the current and previous
 * window from one scan; the payload is cached whole under the 'visibility' data version.
 */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { assembleFanoutSummary } from '@/lib/ai-visibility/fanout-summary';
import { route, RouteError } from '@/lib/route';
import { previousWindow, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

export const GET = route({ cache: true }, async ({ req, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const model = sp.get('model');
  const startDate = sp.get('start_date');
  const endDate = sp.get('end_date');
  const granularity = sp.get('granularity');

  if (!startDate || !endDate) throw new RouteError(400, 'start_date and end_date are required');

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  const dateFrom = startDate.split('T')[0];
  const dateTo = endDate.split('T')[0];
  const params: PipeParams = { workspace_id: workspaceId, date_from: dateFrom, date_to: dateTo };
  if (filterValue(topicId)) params.topic_id = topicId;
  if (filterValue(model)) params.platform = model;
  Object.assign(params, promptIdsParam(promptIds));
  // The previous window of the same length, for the change chips.
  const prev = previousWindow(dateFrom, dateTo);
  const pipeParams = {
    ...params, prev_date_from: prev.from, prev_date_to: prev.to,
    ...(granularity && granularity !== 'daily' ? { granularity } : {}),
  };

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-fanout-summary:v2',
    params: { ...pipeParams, workspace_id: undefined },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.series.length,
    compute: async () => assembleFanoutSummary(await queryPipe('fanouts_overview', pipeParams)),
  }));
});
