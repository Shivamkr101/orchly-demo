/**
 * Reddit (social listening) keywords: the terms the Activation Agent watches Reddit for.
 *
 * The plan's keyword limit was written twice, once in the route and once in the agent's tool, and
 * only the tool woke discovery afterwards, so a keyword added on the page waited for the schedule.
 * One copy now, used by both.
 */
import { isCloud } from '@/lib/edition';
import { TrackingError } from './prompts';
import type { Db } from '@/lib/supabase/db';

/** How many terms the workspace may watch; `max` is null on a self-hosted install, which has no plans. */
export async function redditKeywordLimit(db: Db, workspaceId: string): Promise<{ max: number | null; current: number }> {
  const { count } = await db.from('social_listening_tracked_keywords').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('is_active', true);
  if (!isCloud) return { max: null, current: count ?? 0 };
  let max = 5; // the free trial's
  const { data: ws } = await db.from('workspaces').select('organization_id').eq('id', workspaceId).maybeSingle();
  const orgId = (ws as { organization_id?: string } | null)?.organization_id;
  if (orgId) {
    const { data: sub } = await db.from('organization_subscriptions').select('plan_id').eq('org_id', orgId).eq('status', 'active').maybeSingle();
    const planId = (sub as { plan_id?: string } | null)?.plan_id;
    if (planId) {
      const { data: plan } = await db.from('subscription_plan_base').select('max_social_keywords').eq('id', planId).maybeSingle();
      max = (plan as { max_social_keywords?: number } | null)?.max_social_keywords || 5;
    }
  }
  return { max, current: count ?? 0 };
}

export interface RedditKeyword { id: string; keyword: string; is_active: boolean }

export async function listRedditKeywords(db: Db, { workspaceId }: { workspaceId: string }): Promise<RedditKeyword[]> {
  const { data, error } = await db.from('social_listening_tracked_keywords').select('id, keyword, is_active').eq('workspace_id', workspaceId).eq('is_active', true).order('keyword');
  if (error) throw new Error(error.message);
  return (data ?? []) as RedditKeyword[];
}

/**
 * Watch Reddit for new terms. The limit is checked for the whole batch; a term already watched is
 * reported, not an error; a term that was removed before is switched back on. Discovery is woken so
 * the first threads arrive without waiting for the schedule.
 */
export async function addRedditKeywords(
  db: Db,
  { workspaceId, userId, keywords }: { workspaceId: string; userId?: string | null; keywords: string[] },
): Promise<{ added: RedditKeyword[]; alreadyWatched: string[] }> {
  const wanted = [...new Set(keywords.map((k) => String(k ?? '').trim()).filter(Boolean))];
  if (!wanted.length) throw new TrackingError('validation_error', 'Which term should Reddit be watched for?');

  const { data: existing } = await db.from('social_listening_tracked_keywords').select('id, keyword, is_active').eq('workspace_id', workspaceId);
  const byTerm = new Map(((existing ?? []) as RedditKeyword[]).map((k) => [k.keyword.toLowerCase(), k]));
  const alreadyWatched = wanted.filter((k) => byTerm.get(k.toLowerCase())?.is_active);
  const toReactivate = wanted.map((k) => byTerm.get(k.toLowerCase())).filter((k): k is RedditKeyword => !!k && !k.is_active);
  const toInsert = wanted.filter((k) => !byTerm.has(k.toLowerCase()));

  const limit = await redditKeywordLimit(db, workspaceId);
  const needed = toInsert.length + toReactivate.length;
  if (needed && limit.max != null && limit.current + needed > limit.max) {
    throw new TrackingError('limit_reached', `Plan limit reached (${limit.current}/${limit.max} Reddit keywords, ${needed} more requested). Remove one or upgrade.`);
  }

  const added: RedditKeyword[] = [];
  if (toReactivate.length) {
    const { data, error } = await db.from('social_listening_tracked_keywords')
      .update({ is_active: true, updated_at: new Date().toISOString() })
      .in('id', toReactivate.map((k) => k.id)).select('id, keyword, is_active');
    if (error) throw new Error(error.message);
    added.push(...((data ?? []) as RedditKeyword[]));
  }
  if (toInsert.length) {
    const { data, error } = await db.from('social_listening_tracked_keywords')
      .insert(toInsert.map((keyword) => ({ workspace_id: workspaceId, keyword, is_active: true, created_by: userId ?? null })))
      .select('id, keyword, is_active');
    if (error) throw new Error(error.code === '23505' ? 'That keyword is already being watched.' : error.message);
    added.push(...((data ?? []) as RedditKeyword[]));
  }

  if (added.length) {
    try {
      const { inngest } = await import('@/inngest/client');
      await inngest.send({ name: 'social-listening/check-workspace', data: { workspaceId } });
    } catch { /* the schedule picks it up */ }
  }
  return { added, alreadyWatched };
}

/** Stop watching terms (switched off, as the page does, so they can be switched back on). */
export async function removeRedditKeywords(db: Db, { workspaceId, keywords }: { workspaceId: string; keywords: string[] }): Promise<{ removed: string[] }> {
  const all = await listRedditKeywords(db, { workspaceId });
  const wanted = new Set(keywords.map((k) => k.trim().toLowerCase()));
  const hits = all.filter((k) => wanted.has(k.keyword.toLowerCase()) || wanted.has(k.id));
  if (!hits.length) throw new TrackingError('not_found', 'None of those terms are being watched.');
  const { error } = await db.from('social_listening_tracked_keywords').update({ is_active: false, updated_at: new Date().toISOString() }).in('id', hits.map((k) => k.id));
  if (error) throw new Error(error.message);
  return { removed: hits.map((k) => k.keyword) };
}
