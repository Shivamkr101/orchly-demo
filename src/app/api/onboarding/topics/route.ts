import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { inngest } from '@/inngest/client';
import { savePromptBatch, type BatchPrompt } from '@/lib/tracking/prompt-batch';
import { TrackingError } from '@/lib/tracking';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import { utcDay } from '@/lib/dates/utc';
import { canRunPlatform } from '@/lib/entitlements/server';

export const runtime = 'nodejs';

/**
 * POST /api/onboarding/topics: the onboarding Topics & Prompts save, in one server request (several
 * browser writes in a row failed intermittently on Safari). Replaces the workspace's topics, saves
 * through savePromptBatch like every other "add prompts" surface, seeds the own brand, starts the
 * first scans.
 *
 * Body: { workspace_id, prompts: [{ topic, text, country?, intent?, branding?, branding_edited?, tags? }], country? }
 *   or { workspace_id, topics: [{ name, prompts: string[] }], country? }
 */
/** The inserted prompt columns the first-scan events need. */
interface SavedPrompt { id: string; topic_id: string; prompt_text: string; country: string | null }

const COUNTRY = /^[A-Za-z]{2}$/;
const text = z.string().nullish().catch(null);
const Row = z.object({
  topic: text,
  text,
  country: text,
  intent: text,
  branding: text,
  branding_edited: z.boolean().catch(false).default(false),
  tags: z.array(z.unknown()).optional().catch(undefined),
}).catch({ branding_edited: false });
const Topic = z.object({ name: text, prompts: z.array(z.string()).catch([]).default([]) }).catch({ name: null, prompts: [] });

export const POST = route({
  body: z.object({
    country: z.string().catch('US').default('US'),
    prompts: z.array(Row).optional().catch(undefined),
    topics: z.array(Topic).catch([]).default([]),
  }),
}, async ({ body, db, workspaceId }) => {
  const wlog = log.child({ route: 'onboarding/topics', workspace_id: workspaceId });
  const country = (COUNTRY.test(body.country) ? body.country : 'US').toUpperCase();

  const rows = body.prompts ?? body.topics.flatMap((t) => t.prompts.map((p) => ({ topic: t.name, text: p, country: null, intent: null, branding: null, branding_edited: false, tags: undefined })));
  const items: BatchPrompt[] = rows.flatMap((r) => {
    const topic = r.topic?.trim();
    const promptText = r.text?.trim();
    if (!topic || !promptText) return [];
    return [{
      topic,
      text: promptText,
      country: r.country && COUNTRY.test(r.country) ? r.country.toUpperCase() : country,
      intent: (r.intent ?? undefined) as BatchPrompt['intent'],
      branding: (r.branding ?? undefined) as BatchPrompt['branding'],
      brandingEdited: !!r.branding_edited,
      tags: r.tags?.filter((t): t is string => typeof t === 'string'),
    }];
  });
  if (!items.length) throw new RouteError(400, 'No topics with selected prompts');

  // Onboarding sets the workspace's topics afresh (prompts cascade via FK).
  const { error: deleteError } = await db.from('ai_topics').delete().eq('workspace_id', workspaceId);
  if (deleteError) throw deleteError;

  let insertedPrompts: SavedPrompt[];
  try {
    const saved = await savePromptBatch(db, workspaceId, items);
    insertedPrompts = (saved.prompts ?? []).map((p) => ({
      id: String(p.id), topic_id: String(p.topic_id), prompt_text: String(p.prompt_text), country: p.country ?? null,
    }));
  } catch (e) {
    if (e instanceof TrackingError) throw new RouteError(400, `Failed to save prompts: ${e.message}`);
    throw e;
  } finally {
    // Topics were replaced (and the own brand is seeded below): retire the cached context.
    await invalidateWorkspaceContext(workspaceId);
  }
  const topicsInserted = new Set(insertedPrompts.map((p) => p.topic_id)).size;

  // The first ChatGPT scans now, so a new user sees results in a minute or two rather than at the
  // next orchestrator tick. Best-effort.
  try {
    if (insertedPrompts.length > 0) {
      const { data: brandProfile } = await db
        .from('brand_profiles')
        .select('brand_name, brand_url, aliases, alias_domains')
        .eq('workspace_id', workspaceId)
        .single();
      const primaryBrandDomain = brandProfile?.brand_url || null;

      // The own brand is seeded before the scans run, so the detector attributes the brand's
      // mentions to it rather than creating a 'discovered' brand of the same name. It also
      // reclaims the name from a discovered brand an earlier run created. Best-effort.
      try {
        const bp = brandProfile;
        if (bp?.brand_name || bp?.brand_url) {
          // Server-only function (it trusts its workspace id); membership was checked above.
          // p_name and p_domain accept null in SQL; the generated Args do not mark them nullable.
          const { error } = await db.rpc('upsert_workspace_brand', {
            p_workspace_id: workspaceId,
            p_kind: 'own',
            p_name: bp.brand_name as string,
            p_domain: bp.brand_url as string,
            p_aliases: bp.aliases ?? [],
            p_alias_domains: bp.alias_domains ?? [],
          });
          if (error) throw new Error(error.message);
        }
        await invalidateWorkspaceContext(workspaceId);
      } catch (e) {
        await wlog.error('onboarding/topics: own-brand seed failed', e);
      }

      const today = utcDay();
      // Without the platform's key (a self-hosted install before Bright Data is set) the scan would
      // only record failures; the orchestrator runs these prompts once the key is there.
      const events = !canRunPlatform('chatgpt') ? [] : insertedPrompts.map((p) => ({
        name: 'ai-visibility/execute-single-v2' as const,
        data: {
          promptId: p.id,
          topicId: p.topic_id,
          model: 'chatgpt',
          workspaceId,
          promptText: p.prompt_text,
          country: p.country || country,
          primaryBrandDomain,
          priority: 5,
          force: false,
        },
        // The orchestrator's own key, so Inngest collapses this and its run for the same
        // prompt-model-day into one (the executor's duplicate guard is a read, not a lock). A
        // prompt created moments ago has no attempt yet, so its first dispatch is `-a0`.
        id: `prompt-${p.id}-chatgpt-${today}-a0`,
      }));
      if (events.length) await inngest.send(events);
    }
  } catch (e) {
    await wlog.error('onboarding/topics: first scans failed to start', e);
  }

  // Perception: set up the weekly brand-focused prompt set now, not at the next hourly sweep. The
  // setup waits for Brand Brain's website read so fact questions have facts to work from. Same event
  // id as the sweep, so if both fire Inngest keeps one.
  try {
    await inngest.send({ name: 'perception/setup', data: { workspaceId, waitForBrain: true }, id: `perception-setup-${workspaceId}` });
  } catch (e) {
    // The hourly sweep sets it up anyway.
    wlog.warn('onboarding/topics: perception setup trigger failed', { error: errorMessage(e) });
  }


  return { topicsInserted, promptsInserted: insertedPrompts.length };
});
