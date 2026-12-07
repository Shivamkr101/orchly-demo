import '@edition/server';
/**
 * POST prompt discovery (lib/prompt-discovery). Every field but workspace_id is optional; stage
 * 'topics' returns topic suggestions only, 'prompts' (default) topics and prompts. Nothing is saved:
 * chosen prompts go to POST /api/ai-visibility/prompts/batch. With `stream: true` the response is
 * NDJSON: {type:'progress', ...} lines, then {type:'result', result} or {type:'error', error}.
 */

import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { log } from '@/lib/log';
import { rejectBots } from '@/lib/security/bot-check';
import { runDiscovery, type DiscoveryRequest } from '@/lib/prompt-discovery';
import { limitSpend } from '@/lib/rate-limit/spend';
import { isCloud } from '@/lib/edition';
import { aiSetupProblem } from '@/lib/ai/setup-problem';

export const maxDuration = 180;

const arr = <T,>(v: unknown): T[] | undefined => (Array.isArray(v) ? (v as T[]) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);

export const POST = route({ body: z.record(z.unknown()) }, async ({ body, db, workspaceId, userId }) => {
  const botRefusal = await rejectBots(userId);
  if (botRefusal) return botRefusal;
  const limited = await limitSpend(body.stage === 'topics' ? 'prompt_topics' : 'prompt_research', { userId, workspaceId });
  if (limited) return limited;

  const brand = obj(body.brand);
  const request: DiscoveryRequest = {
    workspaceId,
    stage: body.stage === 'topics' ? 'topics' : 'prompts',
    count: num(body.count),
    brandedShare: num(body.branded_share),
    intentMix: obj(body.intent_mix) as DiscoveryRequest['intentMix'],
    topics: arr<{ id?: string; name: string }>(body.topics)?.filter((t) => t && (t.id || t.name)).slice(0, 12),
    topicCount: num(body.topic_count),
    markets: arr<{ country: string; language: string }>(body.markets)?.slice(0, 5),
    personas: arr<string>(body.personas)?.filter((p) => typeof p === 'string').slice(0, 8),
    context: str(body.context, 2000),
    siteContent: str(body.site_content, 20000),
    brand: brand ? { name: str(brand.name, 120), domain: str(brand.domain, 200) } : undefined,
  };

  // A self-hosted install whose AI is out of credit or has a refused key says so: retrying cannot fix it.
  const failure = (error: unknown) =>
    (!isCloud && aiSetupProblem(error)) || 'Could not discover prompts. Try again in a moment.';
  if (body.stream !== true) {
    try {
      return await runDiscovery(db, request);
    } catch (error) {
      await log.child({ route: 'ai-visibility/discovery', workspace_id: workspaceId }).error('prompt discovery failed', error);
      throw new RouteError(500, failure(error));
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (msg: unknown) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(msg)}\n`)); } catch { /* client went away */ }
      };
      try {
        const result = await runDiscovery(db, request, (p) => send({ type: 'progress', ...p }));
        send({ type: 'result', result });
      } catch (error) {
        await log.child({ route: 'ai-visibility/discovery', workspace_id: workspaceId }).error('prompt discovery failed', error);
        send({ type: 'error', error: failure(error) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
});
