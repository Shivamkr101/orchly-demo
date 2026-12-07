import { loadPerceptionContext } from './context';
import { evaluateQuestion, headToHeadQuestion, writeFactQuestions, MAX_FACT_PROMPTS, MAX_H2H } from './generate';
import type { PerceptionPromptType } from './types';
import type { Db } from '@/lib/supabase/db';
import type { TablesInsert } from '@/types/database';

/**
 * Keep the generated prompt set in step with the workspace, without regenerating it.
 *
 * Runs before every weekly plan and after a settings change, so there is no event plumbing to miss:
 *   - a featured competitor with no evaluate prompt gets one, and the top ones a head-to-head
 *     (templated, no model call);
 *   - checkable Brand Brain facts with no fact question get one, up to the cap (one small model call,
 *     only when something is new);
 *   - automatic prompts about a competitor no longer featured, or a fact that is gone, are switched
 *     off (not deleted: their history stays readable), and switched back on if it returns.
 * Prompts the user wrote or edited (origin 'user') are never touched.
 */
interface PromptRow {
  id: string;
  type: PerceptionPromptType;
  subject_brand_id: string | null;
  rival_brand_id: string | null;
  fact_id: string | null;
  origin: 'auto' | 'user';
  enabled: boolean;
}

export async function reconcilePrompts(db: Db, workspaceId: string): Promise<{ added: number; retired: number; revived: number }> {
  const ctx = await loadPerceptionContext(db, workspaceId);
  const out = { added: 0, retired: 0, revived: 0 };
  if (!ctx.own || !ctx.settings.generated_at) return out;

  const { data } = await db.from('perception_prompts')
    .select('id, type, subject_brand_id, rival_brand_id, fact_id, origin, enabled')
    .eq('workspace_id', workspaceId);
  const prompts = (data ?? []) as PromptRow[];
  const category = ctx.settings.category || 'product';
  const featured = new Set(ctx.featured.map((c) => c.id));
  const factIds = new Set(ctx.facts.map((f) => f.id));

  // Switch automatic prompts off, or back on, as what they are about comes and goes
  const relevant = (p: PromptRow): boolean => {
    if (p.type === 'fact') return !!p.fact_id && factIds.has(p.fact_id);
    if (p.type === 'evaluate') return p.subject_brand_id === ctx.own!.id || featured.has(p.subject_brand_id ?? '');
    if (p.type === 'head_to_head') return featured.has(p.rival_brand_id ?? '');
    return true;
  };
  const auto = prompts.filter((p) => p.origin === 'auto');
  const retire = auto.filter((p) => p.enabled && !relevant(p)).map((p) => p.id);
  const revive = auto.filter((p) => !p.enabled && relevant(p)).map((p) => p.id);
  if (retire.length) await db.from('perception_prompts').update({ enabled: false }).in('id', retire);
  for (const id of revive) {
    // One at a time: the 60-prompt cap trigger refuses the ones that would not fit.
    const { error } = await db.from('perception_prompts').update({ enabled: true }).eq('id', id);
    if (!error) out.revived++;
  }
  out.retired = retire.length;

  // Add what is missing
  const rows: Omit<TablesInsert<'perception_prompts'>, 'workspace_id' | 'origin'>[] = [];
  const has = (pred: (p: PromptRow) => boolean) => prompts.some(pred);
  for (const c of ctx.featured) {
    if (!has((p) => p.type === 'evaluate' && p.subject_brand_id === c.id)) {
      rows.push({ type: 'evaluate', text: evaluateQuestion(c.name, category), subject_brand_id: c.id });
    }
  }
  const h2hOn = prompts.filter((p) => p.type === 'head_to_head' && p.enabled && relevant(p)).length;
  let h2hRoom = Math.max(0, MAX_H2H - h2hOn);
  for (const c of ctx.featured) {
    if (h2hRoom <= 0) break;
    if (!has((p) => p.type === 'head_to_head' && p.rival_brand_id === c.id)) {
      rows.push({ type: 'head_to_head', text: headToHeadQuestion(ctx.own.name, c.name, category), subject_brand_id: ctx.own.id, rival_brand_id: c.id });
      h2hRoom--;
    }
  }
  const factsOn = prompts.filter((p) => p.type === 'fact' && p.enabled && relevant(p)).length;
  const covered = new Set(prompts.filter((p) => p.type === 'fact' && p.fact_id).map((p) => p.fact_id));
  const uncovered = ctx.facts.filter((f) => !covered.has(f.id)).slice(0, Math.max(0, MAX_FACT_PROMPTS - factsOn));
  if (uncovered.length) {
    const questions = await writeFactQuestions(db, workspaceId, ctx.own.name, uncovered).catch(() => []);
    for (const q of questions) rows.push({ type: 'fact', text: q.question, subject_brand_id: ctx.own.id, fact_id: q.factId });
  }

  for (const r of rows) {
    const { error } = await db.from('perception_prompts').insert({ workspace_id: workspaceId, origin: 'auto', ...r });
    if (!error) out.added++;
    else if (String(error.message).includes('perception_prompt_limit')) break;
  }
  return out;
}
