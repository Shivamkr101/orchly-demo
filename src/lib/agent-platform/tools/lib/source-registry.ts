/**
 * What a run has read, and which of an article's links point somewhere it never read. Recorded in the
 * tool adapter for every call (searches, scraped pages, brief competitors, Brand Brain, sitemap).
 * Matched by site, not exact URL: reading a vendor's pricing page licenses its homepage, but citing a
 * publication never opened is how invented statistics get attributed to HBR. Server-only.
 */
import { extractLinks } from './link-check';
import { bareHost } from '@/lib/url';
import type { Db } from '@/lib/supabase/db';

const URL_RE = /https?:\/\/[^\s"'<>()\\\]]+/g;
const MAX_URLS_PER_CALL = 300;

/** Tools whose output is our own writing or our own storage, not something the agent read. */
const NOT_SOURCES = new Set(['save_document', 'edit_document', 'generate_image', 'score_content', 'load_skill']);

/**
 * The site a URL belongs to, for "did the agent read this site" questions. The last two labels, or
 * three when the second-to-last is a short second-level label (example.co.uk, example.com.au).
 */
export function siteOf(url: string): string | null {
  const host = bareHost(url);
  if (!host) return null;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const sld = parts[parts.length - 2];
  const keep = sld.length <= 3 && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-keep).join('.');
}

function urlsIn(value: unknown): string[] {
  let text: string;
  try { text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''; } catch { return []; }
  const found = new Set<string>();
  for (const m of text.matchAll(URL_RE)) {
    found.add(m[0].replace(/[.,;:]+$/, ''));
    if (found.size >= MAX_URLS_PER_CALL) break;
  }
  return [...found];
}

/** Record the URLs a tool call touched. Never throws: provenance must not fail a tool. */
export async function recordRunSources(
  db: Db,
  args: { runId?: string | null; workspaceId: string; tool: string; input?: unknown; output?: unknown },
): Promise<void> {
  if (!args.runId || NOT_SOURCES.has(args.tool)) return;
  const urls = [...new Set([...urlsIn(args.input), ...urlsIn(args.output)])];
  const rows = urls
    .map((url) => ({ url, host: siteOf(url) }))
    .filter((r): r is { url: string; host: string } => !!r.host)
    .map((r) => ({ run_id: args.runId!, workspace_id: args.workspaceId, url: r.url.slice(0, 2000), host: r.host, tool: args.tool }));
  if (!rows.length) return;
  try {
    await db.from('agent_run_sources').upsert(rows, { onConflict: 'run_id,url', ignoreDuplicates: true });
  } catch {
    // Swallowed on purpose; a missing source makes a later check stricter, never a tool fail.
  }
}

/** Every site the given runs have read. */
export async function sitesReadBy(db: Db, runIds: (string | null | undefined)[]): Promise<Set<string>> {
  const ids = [...new Set(runIds.filter((id): id is string => !!id))];
  if (!ids.length) return new Set();
  const { data } = await db.from('agent_run_sources').select('host').in('run_id', ids).limit(10000);
  return new Set(((data ?? []) as { host: string }[]).map((r) => r.host));
}

export interface UnverifiedLink { url: string; context: string }

/**
 * Links whose site the run never read. `ownSite` (the brand's domain) is always allowed: linking the
 * brand's own pages is internal linking, whether or not the sitemap was fetched.
 */
export function unverifiedLinks(markdown: string, sitesRead: Set<string>, ownSite?: string | null): UnverifiedLink[] {
  const own = ownSite ? siteOf(`https://${ownSite}`) : null;
  return extractLinks(markdown)
    .filter((l) => {
      const site = siteOf(l.url);
      return !!site && site !== own && !sitesRead.has(site);
    })
    .slice(0, 20);
}

export const UNVERIFIED_LINK_INSTRUCTION =
  'These links point to sites you never opened or saw in a search result during this run, so nothing ' +
  'you read backs them. For each, either open the page (scrape_page or web_search) and keep the link only ' +
  'if it supports the sentence, or replace it with a source you did read, or remove the claim.';
