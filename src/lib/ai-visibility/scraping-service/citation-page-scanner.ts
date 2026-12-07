/**
 * Brand mentions in cited pages, in two steps so cost scales with distinct URLs rather than
 * workspaces x URLs: ensurePages scrapes each missing or stale URL once for every workspace, and
 * computeWorkspaceMentions matches one workspace's brands over the cached markdown (no network, no
 * LLM).
 */
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { getBlobStore, citationMarkdownKey } from '@/lib/blob-store';
import { canonicalUrl } from '@/lib/url';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { ingest } from '@/lib/analytics/write';
import { toTbDateTime, type CitationMentionEvent } from '@/lib/tinybird/events';
import { scrapeCitationPage, isScrapableCitation } from './citation-scraper';
import { createHash } from 'crypto';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

const logger = log.child({ route: 'citation-page-scanner' });

/** Articles rarely change, so a scraped page is reused for a long time. */
const FETCH_TTL_DAYS = 90;
/** A URL that could not be scraped is cached too, for less time, so it is not re-billed every scan. */
const RETRY_TTL_DAYS = 7;
const SCRAPE_CONCURRENCY = 6;

export interface PageInfo {
  id: string;
  normalized_url: string;
  domain: string;
  status: string;
  markdown_blob_key: string | null;
  /** Present when freshly scraped, which saves a blob read in the mention pass. */
  markdown?: string;
}

interface BrandTerms { brand_id: string; name: string; domain: string | null; isPrimary: boolean; terms: string[] }

async function mapPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      // One page failing must not stop the others.
      try { await fn(items[idx]); } catch (e) { logger.warn('citation page scrape failed', { error: errorMessage(e) }); }
    }
  });
  await Promise.all(workers);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return ''; } };

export class CitationPageScanner {
  private admin = getSupabaseAdmin();
  private blob = getBlobStore();

  /**
   * GLOBAL: ensure each distinct URL has a fresh citation_pages row (scrape once, shared).
   *
   * `triggeredBy` is the workspace whose scan reached this URL. It does not own the result (the page
   * is shared with every tenant that cites it) and is not charged for it; it is what attributes the
   * scraping spend to someone.
   */
  async ensurePages(
    urls: string[],
    triggeredBy: string,
    opts: { force?: boolean } = {},
  ): Promise<Map<string, PageInfo>> {
    // Normalized URL -> one original spelling of it, which is what gets fetched.
    const normMap = new Map<string, string>();
    for (const u of urls) {
      if (!isScrapableCitation(u)) continue;
      const n = canonicalUrl(u);
      if (n && !normMap.has(n)) normMap.set(n, u);
    }
    const normUrls = [...normMap.keys()];
    const out = new Map<string, PageInfo>();
    if (normUrls.length === 0) return out;

    const { data: existing } = await this.admin
      .from('citation_pages')
      .select('id, normalized_url, domain, scrape_status, markdown_blob_key, fetch_expires_at, scraped_at, content_hash')
      .in('normalized_url', normUrls);
    const byUrl = new Map((existing ?? []).map((p) => [p.normalized_url, p]));

    const now = Date.now();
    const toScrape: string[] = [];
    for (const n of normUrls) {
      const e = byUrl.get(n);
      // A failed, empty or blocked scrape is fresh for RETRY_TTL_DAYS from when it was tried, so a
      // permanently unscrapable URL is not re-sent to the paid scraper on every scan.
      const fresh = !!e && (e.scrape_status === 'success'
        ? !!e.fetch_expires_at && new Date(e.fetch_expires_at).getTime() > now
        : !!e.scraped_at && new Date(e.scraped_at).getTime() + RETRY_TTL_DAYS * 86400000 > now);
      if (fresh && !opts.force) {
        out.set(n, { id: e.id, normalized_url: n, domain: e.domain, status: e.scrape_status, markdown_blob_key: e.markdown_blob_key });
      } else {
        toScrape.push(n);
      }
    }

    await mapPool(toScrape, SCRAPE_CONCURRENCY, async (n) => {
      const orig = normMap.get(n)!;
      const domain = normalizeDomain(hostOf(orig)) || hostOf(orig);
      const scraped = await scrapeCitationPage(orig, {
        via: 'usage',
        workspaceId: triggeredBy,
        feature: 'citation-page-scan',
        meta: { url: orig.slice(0, 300), shared: true },
      });
      const blobKey = citationMarkdownKey(n);
      const contentHash = scraped.markdown ? sha256(scraped.markdown) : null;
      if (scraped.status === 'success' && scraped.markdown) {
        await this.blob.putCitationMarkdown(blobKey, scraped.markdown);
      }
      const { data: page } = await this.admin
        .from('citation_pages')
        .upsert({
          normalized_url: n,
          domain,
          url: orig.slice(0, 2000),
          title: scraped.title,
          author: scraped.author,
          published_at: scraped.publishedAt,
          word_count: scraped.wordCount,
          content_hash: contentHash,
          markdown_blob_key: scraped.status === 'success' ? blobKey : null,
          scrape_status: scraped.status,
          scrape_method: scraped.method,
          scrape_error: scraped.error ?? null,
          scraped_at: new Date().toISOString(),
          fetch_expires_at: new Date(now + (scraped.status === 'success' ? FETCH_TTL_DAYS : RETRY_TTL_DAYS) * 86400000).toISOString(),
        }, { onConflict: 'normalized_url' })
        .select('id')
        .single();
      if (!page) return;

      // Links are parsed from the markdown, so a successful rescrape with the content_hash already
      // stored would write back exactly the rows that are there. Skipping it saves a delete and an
      // insert per link on every rescrape.
      const prev = byUrl.get(n);
      const unchanged = scraped.status === 'success' && prev?.scrape_status === 'success'
        && !!contentHash && prev?.content_hash === contentHash && prev?.id === page.id;
      if (!unchanged) await this.admin.from('citation_page_links').delete().eq('page_id', page.id);
      if (!unchanged && scraped.links.length) {
        await this.admin.from('citation_page_links').insert(
          scraped.links.slice(0, 500).map((l) => ({
            page_id: page.id,
            target_url: l.target_url.slice(0, 2000),
            target_domain: l.target_domain.slice(0, 255),
            anchor_text: l.anchor_text?.slice(0, 500) ?? null,
          })),
        );
      }
      out.set(n, { id: page.id, normalized_url: n, domain, status: scraped.status, markdown_blob_key: scraped.status === 'success' ? blobKey : null, markdown: scraped.markdown });
    });

    return out;
  }

  /**
   * Emits each brand mentioned on a page (resolved to its canonical brand_id) to
   * events_citation_mentions. A brand is mentioned when the page is on its domain (branded_url),
   * links to its domain (link), or names it, an alias or its domain in the text (text).
   */
  async computeWorkspaceMentions(
    workspaceId: string,
    pages: PageInfo[],
  ): Promise<{ checked: number; mentioned: number }> {
    const successPages = pages.filter((p) => p.status === 'success' && (p.markdown_blob_key || p.markdown));
    if (successPages.length === 0) return { checked: 0, mentioned: 0 };

    const brands = await this.loadBrandTerms(workspaceId);
    if (brands.length === 0) return { checked: 0, mentioned: 0 };

    const pageIds = successPages.map((p) => p.id);
    const linkDomainsByPage = new Map<string, Set<string>>();
    for (let i = 0; i < pageIds.length; i += 200) {
      const { data: links } = await this.admin
        .from('citation_page_links')
        .select('page_id, target_domain')
        .in('page_id', pageIds.slice(i, i + 200));
      for (const l of links ?? []) {
        if (!linkDomainsByPage.has(l.page_id)) linkDomainsByPage.set(l.page_id, new Set());
        linkDomainsByPage.get(l.page_id)!.add(l.target_domain);
      }
    }

    const eventTime = toTbDateTime(new Date());
    const events: CitationMentionEvent[] = [];
    let checked = 0;
    for (const page of successPages) {
      const md = page.markdown ?? (page.markdown_blob_key ? await this.blob.getCitationMarkdown(page.markdown_blob_key) : null);
      if (!md) continue;
      const hay = md.toLowerCase();
      const linkDomains = linkDomainsByPage.get(page.id) ?? new Set<string>();
      for (const b of brands) {
        checked++;
        let source: 'branded_url' | 'link' | 'text' | null = null;
        if (b.domain && page.domain === b.domain) source = 'branded_url';
        else if (b.domain && linkDomains.has(b.domain)) source = 'link';
        else if (mentionsAny(hay, b.terms)) source = 'text';
        if (source) {
          events.push({
            workspace_id: workspaceId,
            normalized_url: page.normalized_url,
            source_domain: page.domain,
            brand_id: b.brand_id,
            is_primary_brand: b.isPrimary ? 1 : 0,
            ref_source: source,
            event_time: eventTime,
          });
        }
      }
    }
    if (events.length) await ingest('events_citation_mentions', events);
    return { checked, mentioned: events.length };
  }

  /** Own and competitor brands with their search terms: canonical name, aliases, domain and its root. */
  private async loadBrandTerms(workspaceId: string): Promise<BrandTerms[]> {
    const { data: brands } = await this.admin
      .from('workspace_brands')
      .select('id, canonical_name, primary_domain, kind')
      .eq('workspace_id', workspaceId).eq('is_active', true)
      .in('kind', ['own', 'competitor']);
    if (!brands?.length) return [];

    const ids = brands.map((b) => b.id);
    const { data: aliases } = await this.admin
      .from('workspace_brand_aliases')
      .select('brand_id, alias')
      .in('brand_id', ids);
    const aliasByBrand = new Map<string, string[]>();
    for (const a of aliases ?? []) {
      if (!aliasByBrand.has(a.brand_id)) aliasByBrand.set(a.brand_id, []);
      aliasByBrand.get(a.brand_id)!.push(a.alias);
    }

    return brands.map((b) => {
      const domain = b.primary_domain ? normalizeDomain(b.primary_domain) : null;
      const root = domain ? domain.split('.')[0] : null; // "acme" from acme.com
      const terms = new Set<string>();
      if (b.canonical_name) terms.add(b.canonical_name);
      for (const a of aliasByBrand.get(b.id) ?? []) terms.add(a);
      if (domain) terms.add(domain);
      if (root && root.length >= 4) terms.add(root);
      return { brand_id: b.id, name: b.canonical_name ?? '', domain, isPrimary: b.kind === 'own', terms: [...terms].filter((t) => t && t.length >= 3) };
    });
  }
}

/** `hay` is the page text lowercased. */
function mentionsAny(hay: string, terms: string[]): boolean {
  return terms.some((t) => hay.includes(t.toLowerCase()));
}
