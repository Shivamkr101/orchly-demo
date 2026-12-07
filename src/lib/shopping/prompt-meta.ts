/**
 * Prompt text and labels by id, read in parallel with the pipe that names the prompts.
 * The ids are only known once Tinybird answers, and waiting for them before asking Postgres costs a
 * serial round trip on every Prompts view and product page. So the loader starts reading the
 * workspace's prompts at once (one page, which covers almost every workspace) and, only when that
 * page was full and some ids are still missing, fetches those by id afterwards.
 */

import type { Db } from '@/lib/supabase/db';

const PAGE = 1000;
const CHUNK = 200;

export interface PromptMeta {
  prompt_text: string;
  tag_ids: string[];
  branding: string | null;
  intent: string | null;
}

type PromptMetaRow = { id: string; prompt_text: string | null; tag_ids: string[] | null; branding: string | null; intent: string | null };

export function promptMetaLoader(db: Db, workspaceId: string): (ids: string[]) => Promise<Map<string, PromptMeta>> {
  const select = 'id, prompt_text, tag_ids, branding, intent';
  // A query builder runs only when awaited; Promise.resolve starts it now.
  const first: Promise<{ data: PromptMetaRow[] | null }> = Promise.resolve(
    db.from('ai_prompts').select(select).eq('workspace_id', workspaceId).order('id').range(0, PAGE - 1),
  );

  return async (ids: string[]) => {
    const out = new Map<string, PromptMeta>();
    const put = (rows: PromptMetaRow[] | null | undefined) => {
      for (const p of rows ?? []) {
        out.set(p.id, { prompt_text: p.prompt_text ?? '', tag_ids: p.tag_ids ?? [], branding: p.branding ?? null, intent: p.intent ?? null });
      }
    };
    const { data } = await first;
    put(data);
    const missing = [...new Set(ids)].filter((id) => !out.has(id));
    // A short first page is the whole workspace: anything still missing was deleted.
    if (missing.length && (data?.length ?? 0) >= PAGE) {
      const chunks: string[][] = [];
      for (let i = 0; i < missing.length; i += CHUNK) chunks.push(missing.slice(i, i + CHUNK));
      const pages = await Promise.all(chunks.map((c) => db.from('ai_prompts').select(select).eq('workspace_id', workspaceId).in('id', c)));
      for (const p of pages) put(p.data);
    }
    return out;
  };
}
