import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { rejectBots } from '@/lib/security/bot-check';
import { generateTopics, TopicsInputError, type GenerateTopicsInput } from '@/lib/ai-visibility/topics-generator';

export const runtime = 'nodejs';
// One structured call of up to 8k output tokens on gpt-4o; the tail runs past a minute.
export const maxDuration = 300;

/** The generator's own fields; generateTopics validates them for the mode. */
type TopicsBody = Omit<GenerateTopicsInput, 'workspaceId' | 'organizationId' | 'userId'>;

/**
 * POST /api/ai-visibility/topics/generate  { workspaceId, url, mode, ... }
 *
 * Onboarding's topic and prompt generator; lib/ai-visibility/topics-generator.ts has the modes. The
 * organization comes from the membership check, never the body, so a caller cannot bill another org.
 */
export const POST = route({
  body: z.custom<Partial<TopicsBody>>((v) => !!v && typeof v === 'object' && !Array.isArray(v), 'Invalid JSON body'),
}, async ({ body, db, workspaceId, userId, ws }) => {
  const botRefusal = await rejectBots(userId);
  if (botRefusal) return botRefusal;
  const limited = await limitSpend('model', { userId, workspaceId });
  if (limited) return limited;

  try {
    return await generateTopics(db, {
      url: body.url ?? '',
      workspaceId,
      organizationId: ws.organizationId,
      userId,
      companyName: body.companyName,
      mode: body.mode,
      topicName: body.topicName,
      topicDescription: body.topicDescription,
      selectedTopics: body.selectedTopics,
      scrapedContent: body.scrapedContent,
      language: body.language,
      country: body.country,
    });
  } catch (error) {
    if (error instanceof TopicsInputError) throw new RouteError(400, error.message);
    throw error;
  }
});
