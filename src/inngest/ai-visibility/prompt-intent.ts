/**
 * Prompt intent labelling (see lib/ai-visibility/prompt-intent.ts).
 *
 * Runs for a workspace straight after prompts are added, and hourly across every workspace so any
 * prompt that arrived by another path, or whose text changed, is labelled within the hour.
 */

import { inngest } from '@/inngest/client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { classifyPendingIntents } from '@/lib/ai-visibility/prompt-intent';

const db = () => getSupabaseAdmin();

export const promptIntentOnAdd = inngest.createFunction(
  {
    id: 'prompt-intent-on-add',
    name: 'Label Prompt Intent (after add)',
    retries: 2,
    // A burst of adds for one workspace becomes one run.
    debounce: { key: 'event.data.workspaceId', period: '10s' },
  },
  { event: 'ai-visibility/prompts.added' },
  async ({ event, step }) => {
    const labelled = await step.run('classify', () => classifyPendingIntents(db(), { workspaceId: event.data.workspaceId }));
    return { labelled };
  },
);

export const promptIntentSweep = inngest.createFunction(
  { id: 'prompt-intent-sweep', name: 'Label Prompt Intent (hourly sweep)', retries: 1 },
  { cron: '17 * * * *' },
  async ({ step }) => {
    const labelled = await step.run('classify', () => classifyPendingIntents(db()));
    return { labelled };
  },
);
