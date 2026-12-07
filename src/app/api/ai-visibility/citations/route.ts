/**
 * Citations by source domain. One pipe (citations_overview) gives the domain aggregates, type counts
 * and the "% used" denominator; that core is cached whole per filter set, so paging, search and the
 * own/competitor filter run in memory. The URL view's per-domain pages are a second, page-keyed view.
 * Both live under the 'visibility' data version.
 */

import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { canonicalUrl } from '@/lib/url';
import {
  trackedBrandsOf, brandByDomain, filterValue, VISIBILITY_VIEW_TTL_SECONDS,
} from '@/lib/ai-visibility/route-kit';

const num = (v: unknown) => (v == null ? 0 : Number(v));

/** RFC 4180: quote fields containing a comma, quote or newline. */
function toCsv(header: string[], rows: unknown[][]): string {
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

/** citations_pages: one row per cited URL. */
interface CitationPageRow {
  source_domain: string; url: string; title: string | null; content_type: string | null; source_type: string | null;
  citations: number | string; avg_position: number | string | null;
}

/** citations_overview: one row per `section`; `k` is the domain or the type being counted. */
interface CitationsOverviewRow {
  section: 'content_type' | 'source_type' | 'total' | 'domain';
  k: string | null; n: number | string | null;
  days?: string[] | null; day_citations?: unknown[] | null;
  total_citations?: number | string; unique_executions?: number | string;
  source_type?: string | null; platforms?: string[] | null; avg_position?: number | string | null;
}

interface CitationMentionRow { normalized_url: string | null; source_domain: string | null }

interface CitationPage {
  url: string; title: string; citations: number; totalAnswers: number; avgPosition: number | null;
  mentionsBrand: boolean | null; contentType: string; sourceType: string; platformsUsed: string[]; usedPercentage: number;
}

interface CitationsCore {
  domains: Array<{
    domain: string; totalCitations: number; uniqueExecutions: number; sourceType: string;
    platformsUsed: string[]; avgPosition: number | null; daily: { date: string; citations: number }[];
  }>;
  totalExecutions: number;
  contentTypeCounts: Record<string, number>;
  sourceTypeCounts: Record<string, number>;
  mentionedUrls: string[];
  mentionedDomains: string[];
}

export const GET = route({ cache: true }, async ({ req: request, ws: ctx, db, workspaceId, time }) => {
  const sp = request.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const startDate = (sp.get('start_date') || '2000-01-01').split('T')[0];
  const endDate = (sp.get('end_date') || '2100-01-01').split('T')[0];
  const model = sp.get('model');
  const page = parseInt(sp.get('page') || '1');
  const pageSize = parseInt(sp.get('page_size') || '20');
  const ownDomainOnly = sp.get('own_domain_only') === 'true';
  const brandFilter = sp.get('brand_filter'); // 'own' | 'competitor'
  const filterDomain = sp.get('filter_domain') || sp.get('search');
  const contentTypeFilter = sp.get('content_type');
  const sourceTypeFilter = sp.get('source_type');
  const includeAllPages = sp.get('include_all_pages') === 'true';
  const brandDomainParam = sp.get('brand_domain'); // view as this brand instead of the own brand

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  // Own + competitor domains (owner classification) and the own brand (the "mentions you" signal).
  let primaryDomain: string | null = null;
  let ownBrandId: string | null = null;
  const competitorDomains = new Set<string>();
  for (const b of trackedBrandsOf(ctx)) {
    if (b.kind === 'own') ownBrandId = b.id;
    const d = normalizeDomain(b.primary_domain);
    if (!d) continue;
    if (b.kind === 'own') primaryDomain = d;
    else competitorDomains.add(d);
  }
  // Viewing as another brand re-points the "your domain" highlight and the "mentions you" signal;
  // the source-domain table itself is workspace-wide.
  if (brandDomainParam) {
    const nd = normalizeDomain(brandDomainParam);
    const match = brandByDomain(ctx, brandDomainParam);
    if (nd) primaryDomain = nd;
    if (match?.id) ownBrandId = match.id;
  }

  const cp: PipeParams = { workspace_id: workspaceId, date_from: startDate, date_to: endDate };
  if (filterValue(topicId)) cp.topic_id = topicId;
  if (filterValue(model)) cp.platform = model;
  Object.assign(cp, promptIdsParam(promptIds));
  const typeFilters = {
    ...(contentTypeFilter ? { content_type: contentTypeFilter } : {}),
    ...(sourceTypeFilter ? { source_type: sourceTypeFilter } : {}),
  };

  const core = await time('view', withViewCache<CitationsCore>({
    workspaceId,
    domain: 'visibility',
    view: 'ai-citations-core:v1',
    params: { ...cp, workspace_id: undefined, ...typeFilters, brand: ownBrandId },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.domains.length,
    compute: () => loadCore(cp, typeFilters, workspaceId, ownBrandId),
  }));
  const mentionedUrls = new Set(core.mentionedUrls);
  const mentionedDomains = new Set(core.mentionedDomains);
  const totalExecutions = core.totalExecutions;

  let citationsArray = core.domains.map((r) => ({
    ...r,
    totalAnswers: r.uniqueExecutions,
    isOwnDomain: !!primaryDomain && normalizeDomain(r.domain) === primaryDomain,
    // Lets the client run the Competitors ownership filter without a refetch.
    isCompetitorDomain: ((d) => !!d && competitorDomains.has(d))(normalizeDomain(r.domain)),
    percentUsed: totalExecutions > 0 ? Math.round((r.totalCitations / totalExecutions) * 100) : 0,
  }));
  if (ownDomainOnly || brandFilter === 'own') {
    citationsArray = citationsArray.filter((c) => c.isOwnDomain || (primaryDomain && normalizeDomain(c.domain) === primaryDomain));
  } else if (brandFilter === 'competitor') {
    citationsArray = citationsArray.filter((c) => { const d = normalizeDomain(c.domain); return !!d && competitorDomains.has(d); });
  }
  // Domain-view search filters the domain list; URL-view search filters the page list (below).
  if (filterDomain && !includeAllPages) {
    const f = filterDomain.toLowerCase();
    citationsArray = citationsArray.filter((c) => c.domain?.toLowerCase().includes(f));
  }
  citationsArray.sort((a, b) => b.percentUsed - a.percentUsed);

  // CSV export: every cited URL for the range/filters, server-side and uncached (a download).
  if (sp.get('export') === 'csv') {
    const pageRows = await queryPipe<CitationPageRow>('citations_pages', { ...cp, limit: 50000, ...typeFilters });
    let rows = pageRows;
    if (ownDomainOnly || brandFilter === 'own') rows = rows.filter((p) => { const d = normalizeDomain(p.source_domain); return !!d && d === primaryDomain; });
    else if (brandFilter === 'competitor') rows = rows.filter((p) => { const d = normalizeDomain(p.source_domain); return !!d && competitorDomains.has(d); });
    const csv = toCsv(
      ['Domain', 'URL', 'Title', 'Content Type', 'Source Type', 'Used %', 'Citations', 'Avg Position', 'Mentioned'],
      rows.map((p) => [
        p.source_domain, p.url, p.title, p.content_type, p.source_type,
        totalExecutions > 0 ? Math.round((num(p.citations) / totalExecutions) * 100) : 0,
        num(p.citations), p.avg_position ?? '',
        mentionedUrls.has(canonicalUrl(p.url)) ? 'Yes' : 'No',
      ]),
    );
    return new NextResponse(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="citations-${startDate}-to-${endDate}.csv"` } });
  }

  let ourBrand = 0, competitors = 0, others = 0;
  for (const c of citationsArray) {
    const d = normalizeDomain(c.domain);
    if (primaryDomain && d === primaryDomain) ourBrand += c.totalCitations;
    else if (d && competitorDomains.has(d)) competitors += c.totalCitations;
    else others += c.totalCitations;
  }
  const metrics = {
    totalSources: citationsArray.length,
    sourcesMentioningBrand: citationsArray.filter((c) => mentionedDomains.has(c.domain)).length,
    ownerCounts: { ourBrand, competitors, others },
    contentTypeCounts: core.contentTypeCounts,
    sourceTypeCounts: core.sourceTypeCounts,
  };

  const totalCount = citationsArray.length;
  const totalPages = Math.ceil(totalCount / pageSize);
  const startIdx = (page - 1) * pageSize;
  const paginated = citationsArray.slice(startIdx, startIdx + pageSize);
  const pageDomains = paginated.map((c) => c.domain);

  // URL view: the page's domains' cited URLs, and which of them were scanned (so the UI can tell
  // "not mentioned" (false) from "not scanned" (null)). Cached per page of domains.
  const pageData = includeAllPages && pageDomains.length
    ? await time('pages', withViewCache<{ rows: CitationPageRow[]; scanned: string[] }>({
        workspaceId,
        domain: 'visibility',
        view: 'ai-citations-pages:v1',
        params: { ...cp, workspace_id: undefined, ...typeFilters, domains: pageDomains },
        ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
        isEmpty: (v) => !v.rows.length,
        compute: async () => {
          const [rows, scanned] = await Promise.all([
            queryPipe<CitationPageRow>('citations_pages', { ...cp, ...typeFilters, domains: pageDomains }),
            // citation_pages is a GLOBAL page store; one query covers the page's domains.
            db.from('citation_pages').select('normalized_url').eq('scrape_status', 'success').in('domain', pageDomains),
          ]);
          return { rows, scanned: (scanned.data ?? []).map((p) => p.normalized_url) };
        },
      }))
    : { rows: [] as CitationPageRow[], scanned: [] as string[] };
  const scannedSet = new Set(pageData.scanned);

  const pagesByDomain = new Map<string, CitationPage[]>();
  for (const r of pageData.rows) {
    if (!pagesByDomain.has(r.source_domain)) pagesByDomain.set(r.source_domain, []);
    const n = canonicalUrl(r.url);
    pagesByDomain.get(r.source_domain)!.push({
      url: r.url, title: r.title || '', citations: num(r.citations), totalAnswers: num(r.citations),
      avgPosition: r.avg_position == null ? null : num(r.avg_position),
      mentionsBrand: mentionedUrls.has(n) ? true : (scannedSet.has(n) ? false : null),
      contentType: r.content_type || 'unknown', sourceType: r.source_type || 'unknown',
      platformsUsed: [], usedPercentage: totalExecutions > 0 ? Math.round((num(r.citations) / totalExecutions) * 100) : 0,
    });
  }
  // URL-view search: match url / title / domain across the fetched pages.
  if (includeAllPages && filterDomain) {
    const f = filterDomain.toLowerCase();
    for (const [dom, pages] of pagesByDomain) {
      pagesByDomain.set(dom, pages.filter((p) =>
        (p.url || '').toLowerCase().includes(f) || (p.title || '').toLowerCase().includes(f) || dom.toLowerCase().includes(f)));
    }
  }

  const citations = paginated.map((c) => {
    const pages = (pagesByDomain.get(c.domain) || []).sort((a, b) => b.usedPercentage - a.usedPercentage);
    return {
      topic_id: topicId || null, platform: model || 'all', domain: c.domain, sourceType: c.sourceType,
      isOwnDomain: c.isOwnDomain, isCompetitorDomain: c.isCompetitorDomain, totalCitations: c.totalCitations, totalAnswers: c.totalAnswers,
      totalPages: pages.length, uniquePages: pages.length, avgPosition: null, mentionsBrand: mentionedDomains.has(c.domain),
      platformsUsed: c.platformsUsed, usedPercentage: c.percentUsed,
      dailyData: c.daily,
      pages,
    };
  });

  return ({
    citations,
    pagination: { page, pageSize, totalCount, totalPages },
    totalExecutions,
    metrics,
  });
});

/** The filter set's full domain list, type counts, denominator and mentioned-URL set: two pipes, one wave. */
async function loadCore(
  cp: PipeParams, typeFilters: Record<string, string>, workspaceId: string, ownBrandId: string | null,
): Promise<CitationsCore> {
  const [rows, mentionRows] = await Promise.all([
    queryPipe<CitationsOverviewRow>('citations_overview', { ...cp, ...typeFilters }),
    ownBrandId
      ? queryPipe<CitationMentionRow>('citation_mentions_for_brand', { workspace_id: workspaceId, brand_id: ownBrandId })
      : Promise.resolve([] as CitationMentionRow[]),
  ]);
  const contentTypeCounts: Record<string, number> = {};
  const sourceTypeCounts: Record<string, number> = {};
  let totalExecutions = 0;
  const domains: CitationsCore['domains'] = [];
  for (const r of rows) {
    if (r.section === 'content_type') contentTypeCounts[r.k || 'unknown'] = num(r.n);
    else if (r.section === 'source_type') sourceTypeCounts[r.k || 'unknown'] = num(r.n);
    else if (r.section === 'total') totalExecutions = num(r.n);
    else if (r.section === 'domain') {
      const days: string[] = r.days || [];
      const counts: unknown[] = r.day_citations || [];
      domains.push({
        domain: r.k ?? '',
        totalCitations: num(r.total_citations),
        uniqueExecutions: num(r.unique_executions),
        sourceType: r.source_type || 'unknown',
        platformsUsed: r.platforms || [],
        avgPosition: r.avg_position == null ? null : num(r.avg_position),
        daily: days.map((d, i) => ({ date: String(d), citations: num(counts[i]) })).sort((a, b) => a.date.localeCompare(b.date)),
      });
    }
  }
  // Page-level and date-independent: the brand is mentioned in the cited article itself.
  const mentionedUrls = new Set<string>();
  const mentionedDomains = new Set<string>();
  for (const m of mentionRows) {
    if (m.normalized_url) mentionedUrls.add(String(m.normalized_url));
    if (m.source_domain) mentionedDomains.add(String(m.source_domain));
  }
  return {
    domains, totalExecutions, contentTypeCounts, sourceTypeCounts,
    mentionedUrls: [...mentionedUrls], mentionedDomains: [...mentionedDomains],
  };
}
