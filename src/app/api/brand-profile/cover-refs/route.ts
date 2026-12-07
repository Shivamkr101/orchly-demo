import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { fromJson, toJson, type Db } from '@/lib/supabase/db';

/**
 * Reference cover images for the brand's Visual Identity.
 *
 * These are what a cover-image generation is style-matched against, so most blogs' heroes look
 * like they belong to the same publication instead of being invented from scratch every time.
 *
 * Bytes go to the same `attachments` bucket every generated image already uses; only the URL is
 * recorded on `brand_profiles.cover_image_refs`.
 */

/** More than this muddies the style signal rather than sharpening it. */
const MAX_REFS = 3;
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface CoverImageRef {
  url: string;
  note?: string;
  added_at: string;
}

/** The object path inside the attachments bucket that a public URL points at, if it parses. */
function storagePath(url: string): string | null {
  try {
    return decodeURIComponent(url.split('/attachments/')[1] ?? '').split('?')[0];
  } catch {
    return null;
  }
}

async function readRefs(db: Db, workspaceId: string): Promise<CoverImageRef[]> {
  const { data } = await db.from('brand_profiles').select('cover_image_refs').eq('workspace_id', workspaceId).maybeSingle();
  const refs = fromJson<CoverImageRef[] | null>(data?.cover_image_refs ?? null);
  return Array.isArray(refs) ? refs : [];
}

async function writeRefs(db: Db, workspaceId: string, refs: CoverImageRef[]) {
  const { error } = await db.from('brand_profiles').upsert(
    { workspace_id: workspaceId, cover_image_refs: toJson(refs), updated_at: new Date().toISOString() },
    { onConflict: 'workspace_id' },
  );
  if (error) throw error;
}

/** GET ?workspace_id=  The workspace's reference covers. */
export const GET = route({}, async ({ db, workspaceId }) => ({ refs: await readRefs(db, workspaceId) }));

/** POST ?workspace_id=  (multipart: file, note?)  Upload one reference image. */
export const POST = route({}, async ({ req, db, workspaceId }) => {
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw new RouteError(400, 'file is required');
  if (!ALLOWED_TYPES.has(file.type)) throw new RouteError(400, 'Reference images must be PNG, JPEG or WebP');
  if (file.size > MAX_BYTES) throw new RouteError(400, 'Reference images must be under 8MB');
  if ((await readRefs(db, workspaceId)).length >= MAX_REFS) {
    throw new RouteError(400, `You can keep up to ${MAX_REFS} reference covers. Remove one to add another.`);
  }

  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png';
  const path = `brand-references/${workspaceId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await db.storage.from('attachments')
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, cacheControl: '31536000', upsert: false });
  if (error) throw error;
  const { data: urlData } = db.storage.from('attachments').getPublicUrl(path);

  const note = form.get('note');
  const ref: CoverImageRef = {
    url: urlData.publicUrl,
    note: typeof note === 'string' && note.trim() ? note.trim() : undefined,
    added_at: new Date().toISOString(),
  };
  // Re-read before writing: two quick uploads would otherwise clobber each other, since the whole
  // array is rewritten rather than appended to.
  const next = [...(await readRefs(db, workspaceId)), ref].slice(0, MAX_REFS);
  await writeRefs(db, workspaceId, next);
  return { refs: next, added: ref };
});

/** DELETE { workspace_id, url }  Remove one reference. */
export const DELETE = route({
  body: z.object({ url: z.string({ required_error: 'url is required' }).min(1, 'url is required') }),
}, async ({ body: { url }, db, workspaceId }) => {
  const current = await readRefs(db, workspaceId);
  if (!current.some((r) => r.url === url)) throw new RouteError(404, 'Reference not found');
  const next = current.filter((r) => r.url !== url);
  await writeRefs(db, workspaceId, next);

  // Best-effort object cleanup: the row is the source of truth, so an orphaned file is untidy but
  // harmless and must not fail the delete. Only a path under this workspace's own folder is removed,
  // because the url is client-supplied and the removal runs with the service role.
  const path = storagePath(url);
  if (path?.startsWith(`brand-references/${workspaceId}/`) && !path.includes('..')) {
    await db.storage.from('attachments').remove([path]).catch(() => undefined);
  }
  return { refs: next };
});
