/**
 * How Brand Brain fills itself, one function per source. The background jobs (inngest/brand-brain.ts)
 * and the routes call these; nothing else drafts items.
 */
import type { Db } from '@/lib/supabase/db';
import { OpError } from '@/lib/ops/types';
import { addItems, knownItems, type AddResult } from './items';
import { draftItems, draftPriorities } from './draft';

async function brandName(db: Db, workspaceId: string): Promise<string | null> {
  const { data } = await db.from('brand_profiles').select('brand_name').eq('workspace_id', workspaceId).maybeSingle();
  return (data as { brand_name?: string | null } | null)?.brand_name ?? null;
}

/**
 * The About text people wrote (or onboarding wrote from their homepage) into facts. It is theirs, so
 * the result is active. The text itself stays as the Company overview.
 */
export async function learnFromProfile(db: Db, workspaceId: string): Promise<AddResult | null> {
  const { data } = await db.from('brand_profiles').select('brand_name, about_the_brand').eq('workspace_id', workspaceId).maybeSingle();
  const about = (data as { about_the_brand?: string | null } | null)?.about_the_brand ?? '';
  if (about.trim().split(/\s+/).length < 25) return null;
  const items = await draftItems(db, workspaceId, { text: about, brand: (data as { brand_name?: string | null }).brand_name, from: 'the brand profile the team wrote', max: 40, known: await knownItems(db, workspaceId) });
  return addItems(db, { workspaceId, items, source: 'profile', status: 'active' });
}

/** An uploaded file or link into facts for review. Recorded on the file so the page can say "8 facts drafted". */
export async function learnFromFile(db: Db, workspaceId: string, fileId: string): Promise<{ drafted: number }> {
  const { data: file } = await db.from('brain_files').select('id, name, url, content').eq('workspace_id', workspaceId).eq('id', fileId).maybeSingle();
  if (!file) return { drafted: 0 };
  const f = file as { id: string; name: string; url: string | null; content: string | null };
  const items = await draftItems(db, workspaceId, { text: f.content ?? '', brand: await brandName(db, workspaceId), from: `a file they uploaded, "${f.name}"`, max: 30, known: await knownItems(db, workspaceId) });
  const result = items.length
    ? await addItems(db, { workspaceId, items, source: 'file', status: 'review', sourceRef: { file_id: f.id, file_name: f.name, ...(f.url ? { url: f.url } : {}) } })
    : { added: [], duplicates: [], conflicts: [] };
  const drafted = result.added.length + result.conflicts.length;
  await db.from('brain_files').update({ facts_drafted: drafted }).eq('id', fileId);
  return { drafted };
}

/** Free-form lines about current focus into separate, dated priorities (active: the person wrote them). */
export async function addPriorities(db: Db, { workspaceId, userId, text }: { workspaceId: string; userId?: string | null; text: string }): Promise<AddResult> {
  if (text.trim().length < 10) throw new OpError('validation_error', 'Write a line or two about what you are focused on.');
  const items = await draftPriorities(db, workspaceId, text);
  if (!items.length) throw new OpError('validation_error', 'No priorities found in that. Try one sentence per priority.');
  return addItems(db, { workspaceId, userId, items, source: 'you', status: 'active' });
}
