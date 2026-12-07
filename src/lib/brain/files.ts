/**
 * Brand Brain files and links: documents kept whole and searchable, which facts are drafted from. Text
 * arrives already extracted (the browser reads PDFs and Word; the agent brings text). Every path ends
 * in addFile, which indexes the text before returning, so it is searchable at once, and queues fact
 * drafting ('brain/file.added') that sends what it finds to review.
 */
import type { Db } from '@/lib/supabase/db';
import { embedTexts, EMBEDDING_DIM, toPgVector } from '@/lib/ai-visibility/embeddings';
import { OpError } from '@/lib/ops/types';
import type { WebAccounting } from '@/lib/web-data';
import { inngest } from '@/inngest/client';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

/** Roughly 4 chars per token, so ~1,600 chars keeps a chunk near 400 tokens with room for overlap. */
const CHUNK_CHARS = 1600;
const OVERLAP_CHARS = 200;
const MAX_TEXT = 500_000;

export interface BrainFile { id: string; name: string; type: string; url: string | null; status: string; error: string | null; chunk_count: number; facts_drafted: number; file_size: number | null; created_at: string }
const FILE_COLS = 'id, name, type, url, status, error, chunk_count, facts_drafted, file_size, created_at';

/**
 * Split on paragraph boundaries first, falling back to a hard cut only for a paragraph that is
 * itself too long: chunking mid-sentence is what makes retrieved passages read as gibberish. A short
 * line without end punctuation is carried as the heading of the chunks beneath it, so a passage can
 * say where in the document it came from.
 */
export function chunkText(text: string): { content: string; heading: string | null }[] {
  const clean = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const out: { content: string; heading: string | null }[] = [];
  let buf = '';
  // Whether buf holds anything beyond the overlap carried from the last chunk; overlap alone is not a chunk.
  let fresh = false;
  let heading: string | null = null;
  const flush = () => { const body = buf.trim(); if (body && fresh) out.push({ content: body, heading }); buf = ''; fresh = false; };
  for (const p of clean.split(/\n\n+/)) {
    if (p.length < 80 && !/[.!?:;]$/.test(p.trim()) && p.split(/\s+/).length <= 12) { flush(); heading = p.trim(); continue; }
    if (buf.length + p.length + 2 > CHUNK_CHARS) {
      flush();
      buf = (out[out.length - 1]?.content ?? '').slice(-OVERLAP_CHARS);
    }
    if (p.length > CHUNK_CHARS) {
      flush();
      for (let i = 0; i < p.length; i += CHUNK_CHARS - OVERLAP_CHARS) out.push({ content: p.slice(i, i + CHUNK_CHARS), heading });
      continue;
    }
    buf += (buf ? '\n\n' : '') + p;
    fresh = true;
  }
  flush();
  return out;
}

export async function listFiles(db: Db, { workspaceId }: { workspaceId: string }): Promise<BrainFile[]> {
  const { data, error } = await db.from('brain_files').select(FILE_COLS).eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as BrainFile[];
}

/** One page of a file: sized to fit one reply whole (TOOL_MAX_CHARS), or next_offset would skip what the cap cut. */
const READ_CHARS = 16_000;

/**
 * One file's text, by id or name, for when a person points at a document ("use the pricing sheet").
 * Search returns passages; this returns the document in order, a page at a time.
 */
export async function readFile(db: Db, { workspaceId, id, name, offset = 0 }: { workspaceId: string; id?: string; name?: string; offset?: number }) {
  let q = db.from('brain_files').select('id, name, url, content').eq('workspace_id', workspaceId);
  q = id ? q.eq('id', id) : q.ilike('name', `%${(name ?? '').replace(/[%_]/g, '')}%`);
  const { data } = await q.order('created_at', { ascending: false }).limit(5);
  const rows = (data ?? []) as { id: string; name: string; url: string | null; content: string | null }[];
  if (!rows.length) throw new OpError('not_found', 'No file by that name. list_records (kind brain_files) shows what there is.');
  const exact = rows.find((r) => r.name.toLowerCase() === (name ?? '').toLowerCase()) ?? rows[0];
  const text = exact.content ?? '';
  const page = text.slice(offset, offset + READ_CHARS);
  const next = offset + page.length < text.length ? offset + page.length : null;
  return {
    id: exact.id, name: exact.name, url: exact.url, total_chars: text.length, text: page, next_offset: next,
    ...(rows.length > 1 && !id ? { other_matches: rows.filter((r) => r !== exact).map((r) => r.name) } : {}),
  };
}

/** Chunk and embed one file. Stored whole or not at all: half-indexed text reads as complete and is not. */
async function indexFile(db: Db, { workspaceId, fileId }: { workspaceId: string; fileId: string }): Promise<{ chunks: number }> {
  const { data: file } = await db.from('brain_files').select('id, name, content').eq('workspace_id', workspaceId).eq('id', fileId).maybeSingle();
  if (!file) throw new OpError('not_found', 'No such file.');
  const pieces = chunkText((file as { content: string | null }).content ?? '');
  const fail = async (error: string) => {
    await db.from('brain_files').update({ status: 'failed', error, processed_at: new Date().toISOString() }).eq('id', fileId);
    throw new OpError('validation_error', `Could not index "${(file as { name: string }).name}": ${error}.`);
  };
  if (!pieces.length) return fail('no readable text');
  await db.from('brain_files').update({ status: 'processing' }).eq('id', fileId);
  const vectors = await embedTexts(pieces.map((p) => p.content), { supabase: db, workspace_id: workspaceId });
  if (vectors.some((v) => !v || v.length !== EMBEDDING_DIM)) return fail('search indexing is unavailable, try again shortly');
  await db.from('brain_file_chunks').delete().eq('file_id', fileId);
  const { error } = await db.from('brain_file_chunks').insert(pieces.map((p, i) => ({
    file_id: fileId, workspace_id: workspaceId, chunk_index: i, content: p.content, heading: p.heading, embedding: toPgVector(vectors[i] as number[]),
  })));
  if (error) return fail(error.message);
  await db.from('brain_files').update({ status: 'completed', error: null, chunk_count: pieces.length, processed_at: new Date().toISOString() }).eq('id', fileId);
  return { chunks: pieces.length };
}

/**
 * Add a file or link from text the server already has. Searchable when this returns; facts are
 * drafted in the background and arrive for review.
 */
export async function addFile(
  db: Db,
  { workspaceId, userId, name, text, url, type = 'text', size }: { workspaceId: string; userId?: string | null; name: string; text: string; url?: string | null; type?: string; size?: number | null },
): Promise<{ file: BrainFile; chunks: number }> {
  const content = String(text ?? '').trim();
  if (content.length < 50) throw new OpError('validation_error', 'There is not enough text in that to keep (under 50 characters).');
  const { data, error } = await db.from('brain_files').insert({
    workspace_id: workspaceId, name: String(name).slice(0, 200) || 'Untitled', type, url: url ?? null,
    content: content.slice(0, MAX_TEXT), status: 'pending', file_size: size ?? null, created_by: userId ?? null,
  }).select(FILE_COLS).single();
  if (error) throw new Error(error.message);
  const file = data as BrainFile;
  const { chunks } = await indexFile(db, { workspaceId, fileId: file.id });
  await inngest.send({ name: 'brain/file.added', data: { workspaceId, fileId: file.id } }).catch((e) => log.child({ workspace_id: workspaceId }).error('brain: could not queue fact drafting', e, { file_id: file.id }));
  return { file: { ...file, status: 'completed', chunk_count: chunks }, chunks };
}

/** Remove files, their passages, and the facts still waiting for review that came from them. */
export async function removeFiles(db: Db, { workspaceId, ids }: { workspaceId: string; ids: string[] }): Promise<{ removed: string[] }> {
  const { data } = await db.from('brain_files').select('id, name, storage_path').eq('workspace_id', workspaceId).in('id', ids);
  const files = (data ?? []) as { id: string; name: string; storage_path: string | null }[];
  if (!files.length) throw new OpError('not_found', 'None of those are files in this Brand Brain.');
  await db.from('brain_items').delete().eq('workspace_id', workspaceId).eq('status', 'review').in('source_ref->>file_id', files.map((f) => f.id));
  const { error } = await db.from('brain_files').delete().in('id', files.map((f) => f.id));
  if (error) throw new Error(error.message);
  const paths = files.map((f) => f.storage_path).filter(Boolean) as string[];
  if (paths.length) {
    // The rows are gone either way; an orphaned upload only costs storage, so it is logged, not thrown.
    const removed = await db.storage.from('knowledge-base-documents').remove(paths).catch((e) => ({ error: { message: errorMessage(e) } }));
    if (removed.error) log.child({ workspace_id: workspaceId }).warn('brain: could not delete uploaded files', { count: paths.length, error: removed.error.message });
  }
  return { removed: files.map((f) => f.name) };
}

/**
 * A web page's text, for storing as a file. Refuses error pages (by status code, or a title that is
 * plainly an error), which would otherwise be stored as knowledge. The caller says who pays: an agent
 * op meters the scrape itself ({ via: 'caller' }); the public API meters it here.
 */
export async function readUrl(url: string, accounting: WebAccounting): Promise<{ name: string; text: string }> {
  const { getWebData, WebDataError } = await import('@/lib/web-data');
  const web = getWebData();
  const failed = (why: string) =>
    new OpError('validation_error', `${url} did not load (${why}). Nothing was stored; try again later or paste the text instead.`);
  let res;
  try {
    res = await web.scrape(url, { formats: ['markdown'], mainContentOnly: true }, accounting);
  } catch (e) {
    // An error page never reaches here as content: the provider reports it as a failed output.
    if (e instanceof WebDataError) throw failed(e.httpStatus ? `HTTP ${e.httpStatus}` : e.blocked ? 'the site blocked the request' : e.message);
    throw e;
  }
  const title = String(res.metadata.title ?? '');
  if (/\b(4\d\d|5\d\d)\b.*(error|timed out|not found|forbidden|unavailable)|access denied|just a moment/i.test(title)) {
    throw failed(title);
  }
  return { name: title || url, text: res.markdown ?? '' };
}
