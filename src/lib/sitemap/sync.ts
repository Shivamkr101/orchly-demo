/**
 * Sitemap sync: read a workspace's sitemap and every nested one into sitemap_urls, then close the
 * sitemap_sync_jobs row. Runs in sitemap/sync.requested (src/inngest/sitemap-processor.ts). Every
 * URL involved is tenant-controlled, so every request goes through safeFetch.
 */
import { assertPublicUrl, safeFetch } from '@/lib/security/safe-fetch';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';

export interface SitemapUrl {
  url: string;
  lastmod?: string;
  changefreq?: string;
  priority?: number;
}

export interface SitemapSyncRequest {
  jobId: string;
  sitemapUrl: string;
  sitemapConfigId: string;
  workspaceId: string;
  includePatterns?: string[];
  excludePatterns?: string[];
  extractMetadata?: boolean;
}

export interface SitemapSyncStats {
  totalUrlsFound: number;
  urlsProcessed: number;
  metadataExtracted: number;
}

const USER_AGENT = 'Mozilla/5.0 (compatible; OrchlyBot/1.0)';
const MAX_DEPTH = 5;
const BATCH_SIZE = 100;
/** Successful metadata extractions per sync, as before. */
const METADATA_TARGET = 100;
/** Attempts are bounded too, so a site that blocks us is not fetched page by page to the end. */
const METADATA_MAX_ATTEMPTS = 300;
const METADATA_CONCURRENCY = 5;

const stripCdata = (v: string | undefined): string | undefined =>
  v === undefined ? undefined : v.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1').trim();

function isoDate(raw: string | undefined): string | undefined {
  const cleaned = stripCdata(raw);
  if (!cleaned) return undefined;
  const d = new Date(cleaned);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** One sitemap document: its page URLs and the nested sitemaps it points to (a sitemap index). */
export function parseSitemapXml(xml: string): { urls: SitemapUrl[]; nested: string[] } {
  const nested: string[] = [];
  for (const m of xml.matchAll(/<sitemap>[\s\S]*?<loc>([\s\S]*?)<\/loc>[\s\S]*?<\/sitemap>/g)) {
    const loc = stripCdata(m[1]);
    if (loc) nested.push(loc);
  }
  const urls: SitemapUrl[] = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = m[1];
    const loc = stripCdata(block.match(/<loc>([\s\S]*?)<\/loc>/)?.[1]);
    if (!loc) continue;
    const priority = stripCdata(block.match(/<priority>([\s\S]*?)<\/priority>/)?.[1]);
    urls.push({
      url: loc,
      lastmod: isoDate(block.match(/<lastmod>([\s\S]*?)<\/lastmod>/)?.[1]),
      changefreq: stripCdata(block.match(/<changefreq>([\s\S]*?)<\/changefreq>/)?.[1]),
      priority: priority ? parseFloat(priority) || 0 : undefined,
    });
  }
  return { urls, nested };
}

/** Keep URLs containing any include pattern (when there are any), then drop any containing an exclude pattern. */
export function filterSitemapUrls(urls: SitemapUrl[], include: string[] = [], exclude: string[] = []): SitemapUrl[] {
  let out = urls;
  if (include.length) out = out.filter((u) => include.some((p) => u.url.includes(p)));
  if (exclude.length) out = out.filter((u) => !exclude.some((p) => u.url.includes(p)));
  return out;
}

/** Title and description from a page's HTML head. */
export function extractPageMeta(html: string): { title: string; description: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim() : '';
  const patterns = [
    /<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["'][^>]*>/i,
    /<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["'][^>]*>/i,
  ];
  let description = '';
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1]) {
      description = m[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim();
      break;
    }
  }
  return { title, description };
}

/**
 * A placeholder url_hash. The column is NOT NULL, but the BEFORE INSERT trigger
 * trigger_auto_generate_url_hash overwrites it with generate_url_hash(url) (sha256), and the
 * upsert's conflict check sees the trigger's value. Kept identical to the edge function's anyway.
 */
export function sitemapUrlHash(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash << 5) - hash + url.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16);
}

async function collectSitemapUrls(sitemapUrl: string, visited = new Set<string>(), depth = 0): Promise<SitemapUrl[]> {
  if (depth >= MAX_DEPTH || visited.has(sitemapUrl)) return [];
  visited.add(sitemapUrl);
  const res = await safeFetch(sitemapUrl, { headers: { 'User-Agent': USER_AGENT } }, { timeoutMs: 60_000, maxBytes: 50 * 1024 * 1024 });
  if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);
  const { urls, nested } = parseSitemapXml(await res.text());
  for (const child of nested) {
    try {
      new URL(child);
      urls.push(...(await collectSitemapUrls(child, visited, depth + 1)));
    } catch (e) {
      // One broken nested sitemap does not fail the whole sync.
      log.warn(`Skipping nested sitemap ${child}`, { detail: e instanceof Error ? e.message : e });
    }
  }
  return urls;
}

async function fetchPageMeta(url: string): Promise<{ title: string; description: string }> {
  try {
    const res = await safeFetch(
      url,
      { headers: { 'User-Agent': USER_AGENT, Range: 'bytes=0-51200' } },
      { timeoutMs: 5_000, maxBytes: 512 * 1024 },
    );
    if (!res.ok) return { title: '', description: '' };
    return extractPageMeta(await res.text());
  } catch {
    return { title: '', description: '' };
  }
}

/**
 * Run one queued sync job end to end. The caller has already verified that the job belongs to the
 * config and the config to the workspace (verifySitemapJob). Marks the job failed on any error and
 * rethrows.
 */
export async function runSitemapSync(admin: Db, req: SitemapSyncRequest): Promise<SitemapSyncStats> {
  const { jobId, sitemapUrl, sitemapConfigId, workspaceId } = req;
  try {
    await assertPublicUrl(sitemapUrl);
    await admin.from('sitemap_sync_jobs').update({ status: 'processing', started_at: new Date().toISOString() }).eq('id', jobId);

    const all = await collectSitemapUrls(sitemapUrl);
    const filtered = filterSitemapUrls(all, req.includePatterns ?? [], req.excludePatterns ?? []);
    await admin.from('sitemap_sync_jobs').update({ total_urls_found: all.length, total_urls_processed: 0 }).eq('id', jobId);

    const wantMeta = req.extractMetadata !== false;
    let extracted = 0;
    let attempts = 0;
    let processed = 0;

    for (let i = 0; i < filtered.length; i += BATCH_SIZE) {
      const batch = filtered.slice(i, i + BATCH_SIZE);
      const meta = new Map<string, { title: string; description: string; status: string }>();

      if (wantMeta && extracted < METADATA_TARGET && attempts < METADATA_MAX_ATTEMPTS) {
        let next = 0;
        const worker = async () => {
          while (next < batch.length && extracted < METADATA_TARGET && attempts < METADATA_MAX_ATTEMPTS) {
            const item = batch[next++];
            attempts++;
            const m = await fetchPageMeta(item.url);
            const ok = !!(m.title || m.description);
            if (ok) extracted++;
            meta.set(item.url, { ...m, status: ok ? 'extracted' : 'failed' });
          }
        };
        await Promise.all(Array.from({ length: METADATA_CONCURRENCY }, worker));
      }

      const now = new Date().toISOString();
      const rows = batch.map((u) => {
        const m = meta.get(u.url);
        return {
          sitemap_config_id: sitemapConfigId,
          workspace_id: workspaceId,
          url: u.url,
          url_hash: sitemapUrlHash(u.url),
          title: m?.title ?? '',
          description: m?.description ?? '',
          sitemap_source: sitemapUrl,
          priority: u.priority,
          change_frequency: u.changefreq,
          last_modified: u.lastmod,
          last_seen_at: now,
          metadata_status: m?.status ?? 'pending',
          metadata_extracted_at: m?.status === 'extracted' ? now : null,
          is_active: true,
        };
      });
      const { error } = await admin.from('sitemap_urls').upsert(rows as never, { onConflict: 'sitemap_config_id,url_hash', ignoreDuplicates: false });
      if (error) throw new Error(error.message);

      processed += batch.length;
      await admin.from('sitemap_sync_jobs').update({ total_urls_processed: processed, metadata_extracted_count: extracted }).eq('id', jobId);
    }

    const { error: completeError } = await admin.rpc('complete_sitemap_sync_job', {
      p_job_id: jobId,
      p_status: 'completed',
      p_stats: {
        total_urls_found: all.length,
        total_urls_processed: filtered.length,
        new_urls_added: filtered.length,
        urls_updated: 0,
        metadata_extracted_count: extracted,
      },
      p_error_message: null,
    } as never);
    if (completeError) throw new Error(completeError.message);

    return { totalUrlsFound: all.length, urlsProcessed: filtered.length, metadataExtracted: extracted };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await admin
      .rpc('complete_sitemap_sync_job', { p_job_id: jobId, p_status: 'failed', p_stats: {}, p_error_message: message } as never)
      .then(({ error }) => { if (error) void log.error('Could not mark the job failed', error); });
    throw e;
  }
}

/** True when the job belongs to this config and the config to this workspace. */
export async function verifySitemapJob(admin: Db, jobId: string, sitemapConfigId: string, workspaceId: string): Promise<boolean> {
  const { data } = await admin
    .from('sitemap_sync_jobs')
    .select('id')
    .eq('id', jobId)
    .eq('sitemap_config_id', sitemapConfigId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return !!data;
}
