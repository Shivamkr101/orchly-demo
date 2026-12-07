/**
 * The cited URLs of one domain, for the Citations table's row expand. The URL aggregates, the "% used"
 * denominator and the own brand's mentioned-URL set run in one wave; the scanned flags are one more
 * read. Cached whole under the 'visibility' data version.
 */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { canonicalUrl } from '@/lib/url';
import { queryPipe } from '@/lib/tinybird/query';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { route, RouteError } from '@/lib/route';
import { ownBrandOf, scannedUrls, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

type Numeric = number | string | null;

interface DomainUrlRow {
  url: string; title: string | null; citations: Numeric; avg_position: Numeric;
  content_type: string | null; source_type: string | null;
}

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const searchParams = req.nextUrl.searchParams;
  const domain = searchParams.get('domain');
  const topicId = searchParams.get('topic_id');
  const model = searchParams.get('model');
  const startDate = searchParams.get('start_date');
  const endDate = searchParams.get('end_date');

  if (!domain || !startDate || !endDate) throw new RouteError(400, 'domain, start_date, and end_date are required');

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, searchParams));

  const dateFrom = startDate.split('T')[0];
  const dateTo = endDate.split('T')[0];
  const scope: PipeParams = { workspace_id: workspaceId, date_from: dateFrom, date_to: dateTo };
  if (filterValue(topicId)) scope.topic_id = topicId;   // comma list ok, pipe IN(...)
  if (filterValue(model)) scope.platform = model;       // comma list ok, pipe IN(...)
  Object.assign(scope, promptIdsParam(promptIds));
  const ownBrandId = ownBrandOf(ws)?.id ?? null;

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-citation-domain-urls:v2',
    params: { ...scope, workspace_id: undefined, domain, brand: ownBrandId },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.pages.length,
    compute: async () => {
      const [urlRows, execTs, mentionRows] = await Promise.all([
        queryPipe<DomainUrlRow>('citations_by_domain_urls', { ...scope, domain }),
        queryPipe<{ total_executions: Numeric }>('executions_timeseries', scope),
        ownBrandId
          ? queryPipe<{ normalized_url: string | null }>('citation_mentions_for_brand', { workspace_id: workspaceId, brand_id: ownBrandId })
          : Promise.resolve([] as { normalized_url: string | null }[]),
      ]);
      const totalExecutions = execTs.reduce((sum, r) => sum + Number(r.total_executions || 0), 0);

      const urlAggregates = new Map<string, {
        url: string; title: string; citations: number;
        avgPosition: number | null; contentType: string; sourceType: string;
      }>();
      for (const p of urlRows) {
        urlAggregates.set(p.url, {
          url: p.url, title: p.title || '', citations: Number(p.citations || 0),
          avgPosition: p.avg_position != null ? Number(p.avg_position) : null,
          contentType: p.content_type || 'unknown',
          sourceType: p.source_type || 'unknown',
        });
      }

      // Mentioned is true; scanned but not mentioned is false; not scanned yet is null.
      const mentionedSet = new Set<string>();
      for (const m of mentionRows) if (m.normalized_url) mentionedSet.add(String(m.normalized_url));
      const scannedSet = await scannedUrls(db, [...urlAggregates.keys()].map((u) => canonicalUrl(u)));

      const pages = Array.from(urlAggregates.values())
        .map((urlAgg) => {
          const n = canonicalUrl(urlAgg.url);
          const brandMentioned: boolean | null = mentionedSet.has(n) ? true : scannedSet.has(n) ? false : null;
          return {
            url: urlAgg.url, title: urlAgg.title, citations: urlAgg.citations,
            totalAnswers: urlAgg.citations,
            avgPosition: urlAgg.avgPosition,
            mentionsBrand: brandMentioned,
            contentType: urlAgg.contentType, sourceType: urlAgg.sourceType,
            usedPercentage: totalExecutions > 0 ? Math.round((urlAgg.citations / totalExecutions) * 100) : 0,
          };
        })
        .sort((a, b) => b.usedPercentage - a.usedPercentage);

      return {
        domain,
        pages,
        totalPages: pages.length,
        mentionsBrand: pages.some((p) => p.mentionsBrand === true),
        totalExecutions,
      };
    },
  }));
});
