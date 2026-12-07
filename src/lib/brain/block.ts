/**
 * The Brand Brain block, loaded: the one text every agent starts with (core/session.ts) and MCP
 * clients read with get_context (view brand), so both know the business from the same words.
 */
import type { Db } from '@/lib/supabase/db';
import { listBrain } from './items';
import { brainPromptBlock, type BrainProfile } from './prompt';

export async function loadBrainBlock(db: Db, workspaceId: string): Promise<string> {
  const [{ data: profile }, brain, { data: files }] = await Promise.all([
    db.from('brand_profiles')
      .select('brand_name, brand_url, primary_market, primary_language, about_the_brand, writing_style, aliases, brand_colors, logo_url, icon_url, brand_fonts')
      .eq('workspace_id', workspaceId).maybeSingle(),
    listBrain(db, { workspaceId }).catch(() => ({ items: [], groups: [] })),
    db.from('brain_files').select('name').eq('workspace_id', workspaceId).eq('status', 'completed').order('created_at', { ascending: false }).limit(50),
  ]);
  return brainPromptBlock((profile as BrainProfile | null) ?? null, brain.items, brain.groups, (files ?? []) as { name: string }[]);
}
