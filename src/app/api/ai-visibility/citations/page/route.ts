/**
 * The citation page drawer for one cited URL: page metadata, the article markdown, the tracked
 * brands it mentions and its outbound links (tagged with the brand they point at). citation_pages
 * and citation_page_links are global; the mention list is workspace-scoped.
 */

import type { TrackedBrand } from '@/lib/ai-visibility/workspace-brands';
import { getBlobStore } from '@/lib/blob-store';
import { queryPipe } from '@/lib/tinybird/query';
import { canonicalUrl } from '@/lib/url';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { route, RouteError } from '@/lib/route';
import { trackedBrandsOf } from '@/lib/ai-visibility/route-kit';

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const rawUrl = sp.get('url') || '';
  if (!rawUrl) throw new RouteError(400, 'url is required');

  const normalized = canonicalUrl(rawUrl);

  // The page row (global) and the workspace's mentions of it need only the URL: one wave.
  const [{ data: page }, mentionRows] = await time('page', Promise.all([
    db.from('citation_pages')
      .select('id, normalized_url, domain, url, title, author, published_at, word_count, scrape_status, scrape_method, scraped_at, markdown_blob_key')
      .eq('normalized_url', normalized)
      .maybeSingle(),
    queryPipe<{ brand_id: string; is_primary_brand: number | string | null; ref_source: string | null }>('citation_page_brands', { workspace_id: workspaceId, normalized_url: normalized }),
  ]));

  if (!page) {
    return { scanned: false, url: rawUrl, normalized_url: normalized };
  }

  const brandRows = trackedBrandsOf(ws);
  const brandById = new Map<string, TrackedBrand>(brandRows.map((b) => [b.id, b]));
  const brandByDomain = new Map<string, TrackedBrand>();
  for (const b of brandRows) {
    const d = b.primary_domain ? normalizeDomain(b.primary_domain) : null;
    if (d) brandByDomain.set(d, b);
  }

  const [markdown, linkRows] = await time('content', Promise.all([
    page.markdown_blob_key ? getBlobStore().getCitationMarkdown(page.markdown_blob_key) : Promise.resolve(null),
    db.from('citation_page_links').select('target_url, target_domain, anchor_text').eq('page_id', page.id).limit(500),
  ]));

  const mentionedBrands = mentionRows.map((m) => {
    const b = brandById.get(String(m.brand_id));
    return {
      brand_id: m.brand_id,
      name: b?.canonical_name ?? 'Unknown',
      domain: b?.primary_domain ?? null,
      kind: b?.kind ?? null,
      is_primary: Number(m.is_primary_brand) === 1,
      ref_source: m.ref_source,
    };
  }).filter((b) => b.name !== 'Unknown');

  const links = ((linkRows.data ?? []) as { target_url: string; target_domain: string | null; anchor_text: string | null }[]).map((l) => {
    const b = l.target_domain ? brandByDomain.get(l.target_domain) : undefined;
    return {
      url: l.target_url,
      domain: l.target_domain,
      anchor: l.anchor_text,
      brand: b ? { brand_id: b.id, name: b.canonical_name, kind: b.kind } : null,
    };
  });
  // Outbound means off the page's own domain; links to a tracked brand sort first.
  const outboundLinks = links
    .filter((l) => l.domain && l.domain !== page.domain)
    .sort((a, b) => (b.brand ? 1 : 0) - (a.brand ? 1 : 0));

  return {
    scanned: true,
    page: {
      url: page.url || rawUrl,
      normalized_url: page.normalized_url,
      domain: page.domain,
      title: page.title,
      author: page.author,
      published_at: page.published_at,
      word_count: page.word_count,
      scrape_status: page.scrape_status,
      scrape_method: page.scrape_method,
      scraped_at: page.scraped_at,
    },
    markdown: markdown ?? '',
    mentionedBrands,
    outboundLinks,
  };
});
