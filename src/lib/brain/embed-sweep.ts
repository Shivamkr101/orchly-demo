/**
 * Anything in the Brand Brain stored without a vector is invisible to search and to the duplicate
 * check: rows copied in by SQL, or saved while the embedding call was down (items keep the row and
 * a null vector rather than losing what the person said). This finds them and fills them in.
 *
 * Batched per workspace so each call is metered to the workspace it serves.
 */
import type { Db } from '@/lib/supabase/db';
import { embedTexts, toPgVector } from '@/lib/ai-visibility/embeddings';

const BATCH = 100;

async function sweep(db: Db, table: 'brain_items' | 'brain_file_chunks', max: number): Promise<number> {
  const { data } = await db.from(table).select('id, workspace_id, content').is('embedding', null).limit(max);
  const rows = (data ?? []) as { id: string; workspace_id: string; content: string }[];
  const byWorkspace = new Map<string, typeof rows>();
  for (const r of rows) byWorkspace.set(r.workspace_id, [...(byWorkspace.get(r.workspace_id) ?? []), r]);
  let done = 0;
  for (const [workspaceId, list] of byWorkspace) {
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      const vectors = await embedTexts(batch.map((r) => r.content), { supabase: db, workspace_id: workspaceId });
      // If the call failed there is nothing to write; the next sweep tries again.
      if (vectors.every((v) => !v)) return done;
      await Promise.all(batch.map((r, j) => vectors[j]
        ? db.from(table).update({ embedding: toPgVector(vectors[j] as number[]) }).eq('id', r.id).then(() => { done++; })
        : null));
    }
  }
  return done;
}

export async function embedMissing(db: Db, max = 2000): Promise<{ items: number; passages: number }> {
  const items = await sweep(db, 'brain_items', max);
  const passages = await sweep(db, 'brain_file_chunks', max);
  return { items, passages };
}
