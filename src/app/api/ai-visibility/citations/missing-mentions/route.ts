/**
 * Missing mentions: cited URLs against tracked brands, with each brand's mention status. One pipe
 * returns the URLs, the denominator and each brand's mentioned-article set; one Postgres read tells
 * "scanned but not mentioned" (false) from "not scanned yet" (null). Cached whole under the
 * 'visibility' data version.
 */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { canonicalUrl } from '@/lib/url';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { route, RouteError } from '@/lib/route';
import { trackedBrandsOf, scannedUrls, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

const num = (v: unknown) => (v == null ? 0 : Number(v));
const parseList = (s: string | null): string[] => {
  if (!s) return [];
  try { const j: unknown = JSON.parse(s); if (Array.isArray(j)) return j.map(String); } catch { /* a comma list, not JSON */ }
  return s.split(',').map((x) => x.trim()).filter(Boolean);
};

/** mention_gap_matrix: one row per `section`. */
interface GapRow {
  section: 'total' | 'mention' | 'page';
  n?: number | string | null; url?: string | null; brand_ids?: string[] | null;
  source_domain?: string; title?: string | null; citations?: number | string | null;
}

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const startDate = (sp.get('start_date') || '').split('T')[0];
  const endDate = (sp.get('end_date') || '').split('T')[0];
  const model = sp.get('model');
  const mentionedBrands = parseList(sp.get('mentioned_brands'));
  const notMentionedBrands = parseList(sp.get('not_mentioned_brands'));
  if (!startDate || !endDate) throw new RouteError(400, 'start_date and end_date are required');

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  let own: { id: string; name: string; domain: string | null } | null = null;
  const competitors: { id: string; name: string; domain: string }[] = [];
  for (const b of trackedBrandsOf(ws)) {
    const domain = normalizeDomain(b.primary_domain);
    const entry = { id: b.id, name: b.canonical_name || domain || 'Unknown', domain };
    if (b.kind === 'own') own = entry;
    else if (domain) competitors.push(entry as { id: string; name: string; domain: string });
  }
  const brandList = [own, ...competitors].filter(Boolean) as { id: string; name: string; domain: string | null }[];

  const cp: PipeParams = { workspace_id: workspaceId, date_from: startDate, date_to: endDate };
  if (filterValue(topicId)) cp.topic_id = topicId;
  if (filterValue(model)) cp.platform = model;
  Object.assign(cp, promptIdsParam(promptIds));

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-missing-mentions:v2',
    params: { ...cp, workspace_id: undefined, brands: brandList.map((b) => `${b.id}:${b.name}:${b.domain ?? ''}`), mentionedBrands, notMentionedBrands },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.urls.length,
    compute: async () => {
      const rows = await queryPipe<GapRow>('mention_gap_matrix', {
        ...cp, brands: brandList.length ? brandList.map((b) => b.id) : ['00000000-0000-0000-0000-000000000000'],
      });

      let totalExec = 0;
      const brandsByUrl = new Map<string, Set<string>>();
      const urlMap = new Map<string, { url: string; normalized: string; domain: string; title: string; citations: number }>();
      for (const r of rows) {
        if (r.section === 'total') totalExec = num(r.n);
        else if (r.section === 'mention') brandsByUrl.set(String(r.url), new Set((r.brand_ids || []).map(String)));
        else if (r.section === 'page' && r.url) {
          // One entry per normalized URL.
          const n = canonicalUrl(r.url);
          const existing = urlMap.get(n);
          if (existing) existing.citations += num(r.citations);
          else urlMap.set(n, { url: r.url, normalized: n, domain: r.source_domain ?? '', title: r.title || '', citations: num(r.citations) });
        }
      }
      const urls = [...urlMap.values()];
      const scanned = await scannedUrls(db, urls.map((u) => u.normalized));

      const status = (brandId: string, n: string): boolean | null =>
        brandsByUrl.get(n)?.has(brandId) ? true : (scanned.has(n) ? false : null);

      let formatted = urls.map((u) => {
        const mentions: Record<string, boolean | null> = {};
        mentions['own_brand'] = own ? status(own.id, u.normalized) : null;
        for (const c of competitors) mentions[c.domain] = status(c.id, u.normalized);
        return {
          url: u.url, domain: u.domain, title: u.title, citationCount: u.citations,
          usedPercentage: totalExec > 0 ? Math.round((u.citations / totalExec) * 100) : 0,
          favicon: `https://www.google.com/s2/favicons?domain=${u.domain}&sz=32`,
          mentions,
        };
      });

      const keyFor = (bd: string) => (bd === own?.domain || bd === 'own_brand') ? 'own_brand' : bd;
      if (mentionedBrands.length) formatted = formatted.filter((u) => mentionedBrands.every((bd) => u.mentions[keyFor(bd)] === true));
      if (notMentionedBrands.length) formatted = formatted.filter((u) => notMentionedBrands.every((bd) => u.mentions[keyFor(bd)] === false));
      formatted.sort((a, b) => b.usedPercentage - a.usedPercentage);

      return {
        urls: formatted.slice(0, 1000),
        competitors: competitors.map((c) => ({ id: c.id, name: c.name, domain: c.domain })),
        primaryBrand: own ? { name: own.name, domain: own.domain } : null,
      };
    },
  }));
});
