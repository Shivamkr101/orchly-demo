/**
 * The Overview's "Citation Share" chart: per day, distinct executions citing the brand's domain over
 * all executions that day, optionally narrowed to a topic and platform.
 */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { route } from '@/lib/route';
import { filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

const num = (v: unknown) => (v == null ? 0 : Number(v));

export const GET = route({ cache: true }, async ({ req, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const rawDomain = sp.get('domain');
  const dateFrom = (sp.get('start_date') || '2000-01-01').slice(0, 10);
  const dateTo = (sp.get('end_date') || '2100-01-01').slice(0, 10);
  const model = sp.get('model');
  const domain = normalizeDomain(rawDomain || '');
  if (!domain) return { series: [], avg: 0 };

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  const scope: PipeParams = { workspace_id: workspaceId, date_from: dateFrom, date_to: dateTo };
  if (filterValue(topicId)) scope.topic_id = topicId;
  if (filterValue(model)) scope.platform = model;
  Object.assign(scope, promptIdsParam(promptIds));

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-brand-share-trend:v2',
    params: { ...scope, workspace_id: undefined, domain },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.series.length,
    compute: async () => {
      const [citedRows, execTs] = await Promise.all([
        queryPipe<{ day: string; cited_execs: number | string | null }>('brand_citation_share_daily', { ...scope, domain }),
        queryPipe<{ bucket: string; total_executions: number | string | null }>('executions_timeseries', scope),
      ]);
      const citedByDay = new Map<string, number>();
      for (const r of citedRows) citedByDay.set(String(r.day).slice(0, 10), num(r.cited_execs));
      const totalByDay = new Map<string, number>();
      for (const r of execTs) totalByDay.set(String(r.bucket).slice(0, 10), num(r.total_executions));

      const series = [...totalByDay.keys()].sort((a, b) => a.localeCompare(b)).map((day) => {
        const cited = citedByDay.get(day) || 0;
        const total = totalByDay.get(day) || 0;
        return { date: day, share: total > 0 ? Math.round((cited / total) * 1000) / 10 : 0, cited, total };
      });
      const tc = series.reduce((s, p) => s + p.cited, 0), ta = series.reduce((s, p) => s + p.total, 0);
      return { series, avg: ta > 0 ? Math.round((tc / ta) * 1000) / 10 : 0 };
    },
  }));
});
