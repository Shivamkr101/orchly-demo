// Text embeddings (1536 dimensions, text-embedding-3-small unless the AI provider has another) and cosine similarity.
//
// The one embedding entry point: Brand Brain items and files, the page content index, and perception
// terms (grouping what AI says about a brand into attributes and objections). Batched, metered per
// workspace, and degrades to nulls when the call fails.

import { embedMany } from 'ai';
import { gatewayOptions } from '@/lib/ai/gateway';
import { EMBEDDING_DIM, embeddingModel, embeddingOptions } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import type { Db } from '@/lib/supabase/db';

const MODEL = 'openai/text-embedding-3-small';
export { EMBEDDING_DIM };

/**
 * Who to bill an embedding call to, or `null` for the few callers that genuinely have no workspace.
 *
 * Explicit rather than optional, so the choice not to meter one has to be made on purpose and be
 * visible in the diff, not made by forgetting to pass an argument.
 */
export type EmbeddingMeter = {
  supabase: Db;
  workspace_id: string;
  /** The agent run this is part of, so a run is charged for its own searches. */
  run_id?: string | null;
  request_metadata?: Record<string, unknown>;
} | null;

/**
 * Embed many texts in one batched call. Returns one vector per input (order preserved), or null in
 * every slot if the call failed; callers degrade gracefully.
 */
export async function embedTexts(
  texts: string[],
  meter: EmbeddingMeter,
): Promise<(number[] | null)[]> {
  if (texts.length === 0) return [];
  // Embedding inputs are bounded; ~8k chars is well under the model's token limit and keeps cost low.
  const values = texts.map((t) => ((t || '').slice(0, 8000) || ' '));
  const startedAt = Date.now();
  try {
    const result = await embedMany({
      model: embeddingModel(MODEL),
      values,
      providerOptions: { ...embeddingOptions(), ...gatewayOptions({ feature: 'page-embeddings', workspaceId: meter?.workspace_id }) },
    });

    // One row per batched request, not per text: the batch is what is billed, so splitting its cost
    // across inputs would invent a precision the receipt does not have.
    if (meter) {
      await recordModelUsage(meter.supabase, result, {
        workspace_id: meter.workspace_id,
        run_id: meter.run_id ?? null,
        feature: 'page-embeddings',
        action_type: 'embedding',
        model: MODEL,
        duration_ms: Date.now() - startedAt,
        request_metadata: { ...(meter.request_metadata ?? {}), inputs: texts.length },
      });
    }
    // Stored as vector(1536): a model that ignored the requested size would fail every write.
    if (result.embeddings.some((v) => v.length !== EMBEDDING_DIM)) {
      log.warn('embedding model returned the wrong size', { expected: EMBEDDING_DIM, got: result.embeddings[0]?.length });
      return texts.map(() => null);
    }
    return result.embeddings;
  } catch (e) {
    log.warn('embedding request failed', { error: errorMessage(e), inputs: texts.length });
    return texts.map(() => null);
  }
}

export async function embedText(
  text: string,
  meter: EmbeddingMeter,
): Promise<number[] | null> {
  return (await embedTexts([text], meter))[0];
}

/** Cosine similarity in [-1, 1] (0 if either vector is missing or degenerate). */
export function cosineSim(a: number[] | null, b: number[] | null): number {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// pgvector round-trips as a string literal via supabase-js.
export function toPgVector(v: number[]): string { return `[${v.join(',')}]`; }
