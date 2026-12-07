/**
 * One row of page_content: the site's own pages as text, keyed by (workspace_id, normalized_url).
 * Shared by the nightly content index and Brand Brain's onboarding read, so a page saved by either
 * is the same row, never a near-duplicate.
 */
import { createHash } from 'node:crypto';
import { embedText, toPgVector } from '@/lib/ai-visibility/embeddings';
import { bareHost } from '@/lib/url';
import type { Db } from '@/lib/supabase/db';

/**
 * The page key as one string (docs/features/page-360.md): host without www, path lowercased with
 * repeated slashes collapsed, no trailing slash, no query. Site Health, Pages and page_daily key
 * pages the same way, which is what lets the page drawer find this row.
 */
export const normUrl = (u: string): string => {
  try {
    const x = new URL(u.startsWith('http') ? u : `https://${u}`);
    return `${x.hostname.replace(/^www\./, '').toLowerCase()}${x.pathname.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '')}`;
  } catch { return u.toLowerCase(); }
};
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const headingsOf = (md: string): string[] =>
  (md.match(/^#{1,3}\s+.+$/gm) ?? []).map((h) => h.replace(/^#{1,3}\s+/, '').trim()).slice(0, 30);

/** Embed and upsert one scraped page. */
export async function savePage(
  db: Db,
  workspaceId: string,
  page: { url: string; markdown: string; title?: string | null; description?: string | null; headings?: string[] },
): Promise<void> {
  const md = page.markdown.trim();
  const nu = normUrl(page.url);
  const title = page.title || nu;
  const nowIso = new Date().toISOString();
  const embedding = await embedText(`${title}\n\n${md}`, { supabase: db, workspace_id: workspaceId });
  const { error } = await db.from('page_content').upsert({
    workspace_id: workspaceId,
    url: page.url,
    normalized_url: nu,
    domain: bareHost(page.url),
    title,
    description: page.description ?? null,
    content: md.slice(0, 50000),
    headings: page.headings?.length ? page.headings.slice(0, 30) : headingsOf(md),
    word_count: wordCount(md),
    content_hash: sha256(md),
    embedding: embedding ? toPgVector(embedding) : null,
    embedding_model: embedding ? 'text-embedding-3-small' : null,
    embedded_at: embedding ? nowIso : null,
    last_crawled_at: nowIso,
    updated_at: nowIso,
  }, { onConflict: 'workspace_id,normalized_url' });
  if (error) throw new Error(error.message);
}
