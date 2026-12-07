/**
 * Citations for a shared report, from the analytics store: the external URLs AI answers cite (with
 * whether each page mentions the brand), the grouped breakdown by owner and type, and own-brand
 * citations per platform.
 */
import type { Db } from '@/lib/supabase/db';
import { queryPipe } from '@/lib/tinybird/query';
import { canonicalUrl } from '@/lib/url';
import type { ReportData } from '../report-data';
import type { ReportContext } from './context';

interface TopUrlRow { url: string; source_domain: string; citations: number | string }
interface BreakdownRow { domain: string | null; topic_id: string | null; content_type: string | null; source_type: string | null; is_primary_domain: number | boolean; citations: number | string }
interface MentionRow { normalized_url: string | null }
interface PlatformCitationRow { platform: string; citations: number | string }

/** One cited external URL. `brand_mentioned` is null when the page was never scanned. */
export interface CitedUrl { url: string; domain: string; count: number; brand_mentioned: boolean | null }

/** One grouped breakdown bucket; `citations` is the bucket's count. */
export interface CitationBucket {
  domain: string | null;
  topic_id: string | null;
  content_type: string | null;
  semantic_source_type: string | null;
  is_primary_domain: boolean;
  citations: number;
}

const SCANNED_BATCH = 150;

export async function loadCitations(db: Db, ctx: ReportContext): Promise<{ urls: CitedUrl[]; buckets: CitationBucket[] }> {
  const range = { workspace_id: ctx.workspaceId, date_from: ctx.startDate, date_to: ctx.endDate };
  const [topUrlRows, breakdownRows, ownMentionRows] = await Promise.all([
    queryPipe<TopUrlRow>('top_cited_urls', { ...range, limit: 2000 }),
    queryPipe<BreakdownRow>('citations_breakdown', range),
    ctx.ownBrandId
      ? queryPipe<MentionRow>('citation_mentions_for_brand', { workspace_id: ctx.workspaceId, brand_id: ctx.ownBrandId })
      : Promise.resolve([]),
  ]);

  const mentioned = new Set<string>();
  for (const m of ownMentionRows) if (m.normalized_url) mentioned.add(String(m.normalized_url));

  // Scanned pages tell "not mentioned" apart from "never scanned".
  const scanned = new Set<string>();
  const normUrls = topUrlRows.map((r) => canonicalUrl(r.url));
  for (let i = 0; i < normUrls.length; i += SCANNED_BATCH) {
    const { data } = await db
      .from('citation_pages').select('normalized_url')
      .eq('scrape_status', 'success').in('normalized_url', normUrls.slice(i, i + SCANNED_BATCH));
    for (const p of data ?? []) scanned.add(p.normalized_url);
  }

  const ownDomain = (ctx.primaryBrandDomain || '').toLowerCase();
  const urls = topUrlRows
    .filter((r) => (r.source_domain || '').toLowerCase() !== ownDomain)
    .map((r) => {
      const norm = canonicalUrl(r.url);
      const brand_mentioned: boolean | null = mentioned.has(norm) ? true : scanned.has(norm) ? false : null;
      return { url: r.url, domain: r.source_domain, count: Number(r.citations) || 0, brand_mentioned };
    });

  const buckets = breakdownRows.map((c) => ({
    domain: c.domain,
    topic_id: c.topic_id,
    content_type: c.content_type,
    semantic_source_type: c.source_type,
    is_primary_domain: c.is_primary_domain === 1 || c.is_primary_domain === true,
    citations: Number(c.citations) || 0,
  }));
  return { urls, buckets };
}

/** Own-brand citations per platform, keyed like bundle.byModel. Empty when the read fails. */
export async function platformCitations(ctx: ReportContext): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const rows = await queryPipe<PlatformCitationRow>('citations_by_platform', { workspace_id: ctx.workspaceId, date_from: ctx.startDate, date_to: ctx.endDate });
    for (const r of rows ?? []) out.set(String(r.platform), Number(r.citations) || 0);
  } catch (e) {
    ctx.log.warn('shared report: per-platform citations failed', { error: e instanceof Error ? e.message : String(e) });
  }
  return out;
}

/** Citations by owner (the brand, a tracked competitor, anyone else) and by content and source type. */
export function citationMetrics(buckets: CitationBucket[], ctx: ReportContext): NonNullable<ReportData['citationMetrics']> {
  const contentTypeCounts: Record<string, number> = {};
  const sourceTypeCounts: Record<string, number> = {};
  const ownerCounts = { ourBrand: 0, competitors: 0, others: 0 };
  const competitorDomains = new Set(ctx.competitors.filter((c) => c.domain).map((c) => c.domain!.toLowerCase()));
  const ownDomain = ctx.primaryBrandDomain?.toLowerCase();
  for (const c of buckets) {
    const n = c.citations || 0;
    if (c.content_type) contentTypeCounts[c.content_type] = (contentTypeCounts[c.content_type] || 0) + n;
    if (c.semantic_source_type) sourceTypeCounts[c.semantic_source_type] = (sourceTypeCounts[c.semantic_source_type] || 0) + n;
    const domain = c.domain?.toLowerCase();
    if (c.is_primary_domain || domain === ownDomain) ownerCounts.ourBrand += n;
    else if (domain && competitorDomains.has(domain)) ownerCounts.competitors += n;
    else ownerCounts.others += n;
  }
  return { ownerCounts, contentTypeCounts, sourceTypeCounts };
}
