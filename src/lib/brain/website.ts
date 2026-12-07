/**
 * The workspace's own website as a Brand Brain source. Text comes from page_content, which the
 * nightly content index keeps current, so reading costs no scraping. Only key pages are read (home,
 * pricing, product, features, solutions, integrations, about, pinned), and only when their text
 * changed. Findings go to review, except on the first read at setup.
 */
import type { Db } from '@/lib/supabase/db';
import { addItems, knownItems } from './items';
import { draftItems } from './draft';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

/**
 * Pages that say what a business is, sells and who it serves: a key section, or one page inside it
 * (/products/identity-verification). Industries and use cases are where audience lives.
 */
const KEY_PATH = /^\/?(pricing|plans|features?|products?|platform|solutions?|industries|use-cases|integrations?|about|about-us|company|why-[\w-]+|for-[\w-]+|agencies|customers)(\/[\w-]+)?\/?$/i;
export const MAX_AUTO_PAGES = 8;

/**
 * The key pages to read, from paths alone: section pages before the pages inside them, at most two
 * per section so one big section (forty product pages) cannot crowd out pricing, about and audience.
 */
export function pickKeyPaths<T>(rows: T[], path: (r: T) => string, max = MAX_AUTO_PAGES): T[] {
  const depth = (p: string) => p.split('/').filter(Boolean).length;
  const matched = rows.filter((r) => KEY_PATH.test(path(r))).sort((a, b) => depth(path(a)) - depth(path(b)) || path(a).length - path(b).length);
  const perSection = new Map<string, number>();
  const out: T[] = [];
  for (const r of matched) {
    const section = path(r).split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
    if ((perSection.get(section) ?? 0) >= 2) continue;
    perSection.set(section, (perSection.get(section) ?? 0) + 1);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}

export interface WebsitePage { url: string; title: string | null; pinned: boolean; facts_drafted: number; read_at: string | null }

const pathOf = (normalized: string) => normalized.replace(/^[^/]+/, '') || '/';

/**
 * The pages worth reading: pinned ones, the home page, then key paths, shallow first. Chosen from
 * URLs alone (a large site has thousands of pages); text is fetched for the chosen few only.
 */
async function keyPages(db: Db, workspaceId: string, withContent = false): Promise<{ url: string; title: string | null; content: string; content_hash: string | null; pinned: boolean }[]> {
  const [{ data: pages }, { data: tracked }] = await Promise.all([
    db.from('page_content').select('normalized_url, title, content_hash, word_count').eq('workspace_id', workspaceId).limit(5000),
    db.from('brain_website_pages').select('url, pinned').eq('workspace_id', workspaceId),
  ]);
  const pinned = new Set(((tracked ?? []) as { url: string; pinned: boolean }[]).filter((t) => t.pinned).map((t) => t.url));
  const rows = ((pages ?? []) as { normalized_url: string; title: string | null; content_hash: string | null; word_count: number | null }[])
    .filter((p) => (p.word_count ?? 100) >= 40);
  const home = rows.filter((p) => pathOf(p.normalized_url) === '/' && !pinned.has(p.normalized_url));
  const auto = pickKeyPaths(rows.filter((p) => !pinned.has(p.normalized_url) && pathOf(p.normalized_url) !== '/'), (p) => pathOf(p.normalized_url));
  const chosen = [...rows.filter((p) => pinned.has(p.normalized_url)), ...home.slice(0, 1), ...auto];
  let text = new Map<string, string>();
  if (withContent && chosen.length) {
    const { data } = await db.from('page_content').select('normalized_url, content').eq('workspace_id', workspaceId).in('normalized_url', chosen.map((c) => c.normalized_url));
    text = new Map(((data ?? []) as { normalized_url: string; content: string | null }[]).map((r) => [r.normalized_url, r.content ?? '']));
  }
  return chosen.map((p) => ({ url: p.normalized_url, title: p.title, content: text.get(p.normalized_url) ?? '', content_hash: p.content_hash, pinned: pinned.has(p.normalized_url) }));
}

export async function listWebsitePages(db: Db, workspaceId: string): Promise<WebsitePage[]> {
  const [pages, { data: tracked }] = await Promise.all([keyPages(db, workspaceId), db.from('brain_website_pages').select('url, facts_drafted, read_at').eq('workspace_id', workspaceId)]);
  const byUrl = new Map(((tracked ?? []) as { url: string; facts_drafted: number; read_at: string | null }[]).map((t) => [t.url, t]));
  return pages.map((p) => ({ url: p.url, title: p.title, pinned: p.pinned, facts_drafted: byUrl.get(p.url)?.facts_drafted ?? 0, read_at: byUrl.get(p.url)?.read_at ?? null }));
}

export async function pinPage(db: Db, { workspaceId, url, pinned }: { workspaceId: string; url: string; pinned: boolean }): Promise<void> {
  const normalized = url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase();
  await db.from('brain_website_pages').upsert({ workspace_id: workspaceId, url: normalized, pinned }, { onConflict: 'workspace_id,url' });
}

/**
 * Read the key pages whose text changed since the last read. `first` (setup, backfill) stores what
 * it finds as active; later reads send it to review, since it may disagree with what people wrote.
 */
export async function readWebsite(db: Db, { workspaceId, first = false, force = false }: { workspaceId: string; first?: boolean; force?: boolean }): Promise<{ pages: number; drafted: number; review: number }> {
  const [pages, { data: tracked }, { data: profile }] = await Promise.all([
    keyPages(db, workspaceId, true),
    db.from('brain_website_pages').select('url, content_hash').eq('workspace_id', workspaceId),
    db.from('brand_profiles').select('brand_name').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  const lastHash = new Map(((tracked ?? []) as { url: string; content_hash: string | null }[]).map((t) => [t.url, t.content_hash]));
  const changed = pages.filter((p) => force || !p.content_hash || lastHash.get(p.url) !== p.content_hash);
  let drafted = 0;
  let review = 0;
  for (const page of changed) {
    // Re-read after each page, so one page never repeats what the previous one added.
    const known = await knownItems(db, workspaceId);
    let items: Awaited<ReturnType<typeof draftItems>>;
    try {
      items = await draftItems(db, workspaceId, { text: page.content, brand: (profile as { brand_name?: string } | null)?.brand_name, from: `their website, ${page.url}`, max: 20, known });
    } catch (e) {
      // Not marked as read: the page's hash stays unrecorded, so the next run tries it again.
      log.child({ workspace_id: workspaceId }).warn('brain/website: drafting failed', { url: page.url, error: errorMessage(e) });
      continue;
    }
    const result = items.length
      ? await addItems(db, { workspaceId, items, source: 'website', status: first ? 'active' : 'review', sourceRef: { url: page.url } })
      : { added: [], duplicates: [], conflicts: [] };
    const n = result.added.length + result.conflicts.length;
    drafted += n;
    review += first ? result.conflicts.length : n;
    await db.from('brain_website_pages').upsert({
      workspace_id: workspaceId, url: page.url, title: page.title, pinned: page.pinned, content_hash: page.content_hash, facts_drafted: n, read_at: new Date().toISOString(),
    }, { onConflict: 'workspace_id,url' });
  }
  return { pages: changed.length, drafted, review };
}
