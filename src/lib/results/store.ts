import { toJson } from '@/lib/supabase/db';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { OpError } from '@/lib/ops/types';
import { writeParquet } from './duck';
import { RESULT_TTL_MS, type ResultColumn, type ResultMeta, type ResultOwner } from './types';
import { log } from '@/lib/log';

/*
 * Where results live.
 *
 *   file      private Storage bucket `agent-results`, <workspace>/<id>.parquet
 *   metadata  agent_results (service role only): owner, columns with roles, summary, notes, source
 *   cache     this instance's tmp dir, by id. A result never changes, so a cached file is always right
 *
 * OWNERSHIP: a result belongs to one workspace and to the principal that made it (types.ts). It is
 * served only to that principal in that workspace; anyone else asking for the id gets "not found",
 * never "forbidden". The cleanup job (src/inngest/agent-results-cleanup.ts) deletes both a day after
 * expiry.
 */

export const RESULTS_BUCKET = 'agent-results';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const randomId = (n: number) => [...randomBytes(n)].map((b) => ALPHABET[b & 31]).join('');

export const newResultId = () => `r_${randomId(16)}`;
const isResultId = (s: string) => /^r_[a-z2-7]{16}$/.test(s);

/** Largest result file kept: the bucket's own limit. Above it the answer must narrow. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** The tmp dir holds at most this much (a Vercel function has 512 MB). */
const CACHE_BYTES = 300_000_000;
const CACHE_DIR = join(tmpdir(), 'orchly-results');

const db = () => getSupabaseAdmin();

export async function scratchDir(): Promise<string> {
  const dir = join(CACHE_DIR, `w_${randomId(10)}`);
  await mkdir(dir, { recursive: true });
  return dir;
}

const fileKey = (workspaceId: string, file: string) => `${workspaceId}/${file}`;

const unavailable = (what: string) => new OpError('unavailable', `${what} failed.`, undefined, 'Retry in a few seconds.');

export async function uploadFile(key: string, path: string, contentType = 'application/octet-stream'): Promise<number> {
  const body = await readFile(path);
  if (body.byteLength > MAX_FILE_BYTES) {
    throw new OpError('validation_error', `That answer is ${Math.round(body.byteLength / 1e6)} MB, above the ${Math.round(MAX_FILE_BYTES / 1e6)} MB one result may hold.`,
      undefined, 'Ask for fewer days, fewer dimensions or columns, or filter first.');
  }
  const { error } = await db().storage.from(RESULTS_BUCKET).upload(key, body, { contentType, upsert: false });
  if (error) {
    void log.error('Saved result upload failed', error, { key });
    throw unavailable('Saving the result');
  }
  return body.byteLength;
}

/** Keeps the tmp cache under CACHE_BYTES, oldest files first. Never throws. */
async function evict(): Promise<void> {
  try {
    const names = (await readdir(CACHE_DIR)).filter((n) => n.endsWith('.parquet'));
    const files = await Promise.all(names.map(async (n) => ({ n, s: await stat(join(CACHE_DIR, n)) })));
    let total = files.reduce((a, f) => a + f.s.size, 0);
    for (const f of files.sort((a, b) => a.s.atimeMs - b.s.atimeMs)) {
      if (total <= CACHE_BYTES) break;
      await rm(join(CACHE_DIR, f.n), { force: true });
      total -= f.s.size;
    }
  } catch { /* a full cache only costs a download */ }
}

function rowToMeta(r: Record<string, unknown>): ResultMeta {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    organizationId: (r.organization_id as string | null) ?? null,
    principal: String(r.principal),
    source: String(r.source),
    sourceArgs: (r.source_args as Record<string, unknown>) ?? {},
    parentIds: (r.parent_ids as string[]) ?? [],
    columns: (r.columns as ResultColumn[]) ?? [],
    rowCount: Number(r.row_count ?? 0),
    bytes: Number(r.bytes ?? 0),
    storageKey: String(r.storage_key),
    summary: (r.summary as Record<string, unknown> | null) ?? null,
    notes: (r.notes as string[]) ?? [],
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
  };
}

export interface NewResult {
  source: string;
  sourceArgs: Record<string, unknown>;
  columns: ResultColumn[];
  summary?: Record<string, unknown> | null;
  notes?: string[];
  parentIds?: string[];
}

/** Record a result whose Parquet file is already at `path` (SQL over results writes its own). */
export async function persistFile(owner: ResultOwner, id: string, path: string, rowCount: number, r: NewResult): Promise<ResultMeta> {
  const key = fileKey(owner.workspaceId, `${id}.parquet`);
  const bytes = await uploadFile(key, path);
  // The file just written is this result's, so it becomes the cache entry.
  await rename(path, join(CACHE_DIR, `${id}.parquet`)).catch(() => {});
  const { data, error } = await db().from('agent_results').insert({
    id,
    workspace_id: owner.workspaceId,
    organization_id: owner.organizationId,
    principal: owner.principal,
    source: r.source,
    source_args: toJson(r.sourceArgs),
    parent_ids: r.parentIds ?? [],
    columns: toJson(r.columns),
    row_count: rowCount,
    bytes,
    storage_key: key,
    summary: r.summary ? toJson(r.summary) : null,
    notes: r.notes ?? [],
    expires_at: new Date(Date.now() + RESULT_TTL_MS).toISOString(),
  }).select('*').single();
  if (error || !data) {
    void log.error('insert', error);
    throw unavailable('Saving the result');
  }
  void evict();
  return rowToMeta(data as Record<string, unknown>);
}

/** Save rows as a new result: Parquet, then Storage, then agent_results. */
export async function saveRows(owner: ResultOwner, rows: Array<Record<string, unknown>>, r: NewResult): Promise<ResultMeta> {
  await mkdir(CACHE_DIR, { recursive: true });
  const id = newResultId();
  const path = join(CACHE_DIR, `${id}.tmp.parquet`);
  try {
    await writeParquet(rows, r.columns, path);
    return await persistFile(owner, id, path, rows.length, r);
  } finally {
    await rm(path, { force: true }).catch(() => {});
  }
}

/** How to make a result again, for the message when it has expired. */
const redo = (m: ResultMeta) => `call ${m.source} again with ${JSON.stringify(m.sourceArgs).slice(0, 600)}`;

/**
 * The results this owner holds, by id, in the order asked. Not found for an id that is not theirs;
 * an expired one says how to recreate it.
 */
export async function loadResults(owner: ResultOwner, ids: string[]): Promise<ResultMeta[]> {
  const wanted = [...new Set(ids.map((x) => x.trim().toLowerCase()))];
  const malformed = wanted.filter((x) => !isResultId(x));
  if (malformed.length) {
    throw new OpError('not_found', `${malformed.join(', ')} ${malformed.length > 1 ? 'are not result ids' : 'is not a result id'}.`, undefined,
      'Result ids look like r_ followed by 16 letters and digits; get_results view list shows yours.');
  }
  const { data, error } = await db().from('agent_results').select('*')
    .in('id', wanted).eq('principal', owner.principal).eq('workspace_id', owner.workspaceId);
  if (error) throw unavailable('Reading results');
  const byId = new Map((data ?? []).map((r) => rowToMeta(r as Record<string, unknown>)).map((m) => [m.id, m]));
  const missing = wanted.filter((x) => !byId.has(x));
  if (missing.length) {
    throw new OpError('not_found', `No result ${missing.join(', ')} here.`, undefined,
      'Results belong to the conversation or key that made them and last 24 hours; get_results view list shows the live ones.');
  }
  const now = Date.now();
  for (const m of byId.values()) {
    if (Date.parse(m.expiresAt) <= now) throw new OpError('not_found', `Result ${m.id} expired at ${m.expiresAt}.`, undefined, `Recreate it: ${redo(m)}.`);
  }
  return wanted.map((x) => byId.get(x)!);
}

/** A local path holding the result's file, downloaded on a cold instance. */
export async function localFile(meta: ResultMeta): Promise<string> {
  await mkdir(CACHE_DIR, { recursive: true });
  const path = join(CACHE_DIR, `${meta.id}.parquet`);
  try {
    if ((await stat(path)).size === meta.bytes) return path;
  } catch { /* not cached */ }
  const { data, error } = await db().storage.from(RESULTS_BUCKET).download(meta.storageKey);
  if (error || !data) {
    if (/not.?found|404/i.test(error?.message ?? '')) {
      throw new OpError('not_found', `Result ${meta.id}'s file is gone.`, undefined, `Recreate it: ${redo(meta)}.`);
    }
    throw unavailable('Reading the result');
  }
  const tmp = `${path}.${randomId(6)}.part`;
  await writeFile(tmp, new Uint8Array(await data.arrayBuffer()));
  await rename(tmp, path);
  void evict();
  return path;
}

/** This owner's live results, newest first. */
export async function listResults(owner: ResultOwner, limit = 50): Promise<ResultMeta[]> {
  const { data, error } = await db().from('agent_results').select('*')
    .eq('principal', owner.principal).eq('workspace_id', owner.workspaceId)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw unavailable('Reading results');
  return (data ?? []).map((r) => rowToMeta(r as Record<string, unknown>));
}

/** The key of an export file made from a result. Same folder, so the cleanup job removes it too. */
export const exportKey = (meta: ResultMeta, ext: 'csv' | 'jsonl' | 'parquet') => fileKey(meta.workspaceId, `${meta.id}-${randomId(6)}.${ext}`);

/** A link to one file that works without signing in, for `ttlSeconds`, downloading as `name`. */
export async function signedDownload(key: string, name: string, ttlSeconds: number): Promise<{ url: string; expiresAt: string }> {
  const { data, error } = await db().storage.from(RESULTS_BUCKET).createSignedUrl(key, ttlSeconds, { download: name });
  if (error || !data?.signedUrl) throw unavailable('Making the download link');
  return { url: data.signedUrl, expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString() };
}
