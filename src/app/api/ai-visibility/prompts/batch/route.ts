/**
 * Add a batch of prompts with their labels: the one save behind Research with Orchly AI, custom
 * prompts, CSV import and onboarding. `topic` is an id or a name (created when new). The plan limit
 * is per organization: what fits is added, the rest comes back in `skipped` ('over plan limit').
 */

import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { savePromptBatch, type BatchPrompt } from '@/lib/tracking/prompt-batch';
import { TrackingError } from '@/lib/tracking';

/** One prompt as the client sends it. savePromptBatch coerces and checks each field. */
type RawBatchPrompt = Record<string, unknown> | null | undefined;

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

export const POST = route({
  body: z.object({ prompts: z.array(z.custom<RawBatchPrompt>()).catch([]) }),
}, async ({ body, db, workspaceId }) => {
  const items = body.prompts.map((p) => ({
    text: p?.text,
    topic: p?.topic,
    country: p?.country,
    intent: p?.intent,
    intentEdited: !!p?.intent_edited,
    branding: p?.branding,
    brandingEdited: !!p?.branding_edited,
    tags: strings(p?.tags),
    models: strings(p?.models),
  }) as BatchPrompt);
  if (!items.length) throw new RouteError(400, 'Pick at least one prompt.');

  try {
    const { added, skipped, promptIds, overLimit, limit } = await savePromptBatch(db, workspaceId, items);
    return { added, skipped, promptIds, overLimit, limit };
  } catch (error) {
    if (error instanceof TrackingError) throw new RouteError(error.code === 'limit_reached' ? 403 : 400, error.message);
    throw error;
  }
});
