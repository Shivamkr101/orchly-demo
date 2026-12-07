/**
 * Every model call gets its model here. Call sites name models as `vendor/model` (Vercel AI Gateway's
 * ids); this file serves them through the configured AI provider: AI Gateway, OpenRouter, direct
 * OpenAI / Anthropic / Google keys, or any OpenAI-compatible server. A provider that cannot serve a
 * vendor's model gets the closest one it can (`AI_MODEL_FAST`, `AI_MODEL_STRONG`). docs/platform/ai-providers.md
 */
import { gateway } from '@ai-sdk/gateway';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { EmbeddingModel, ImageModel, LanguageModel } from 'ai';
import { aiProvider, DIRECT_KEYS, type DirectVendor } from './provider';

/**
 * The model for high-volume extraction and classification: brand and sentiment detection on every
 * tracked answer, theme labelling, Reddit and reply sorting.
 *
 * Measured on 40 tracked answers, against Claude Sonnet 5 as the reference: it found other brands at
 * F1 0.86 where gpt-4o-mini managed 0.55, matched sentiment 91% of the time against 81%, and answered
 * faster (3.3s median against 4.4s). GPT-5 nano and GPT-5.6 Luna were no better and 3 to 12 times slower.
 */
export const EXTRACTION_MODEL = 'google/gemini-3.1-flash-lite';

/** Vectors are stored as vector(1536), so every embedding model is asked for that many dimensions. */
export const EMBEDDING_DIM = 1536;

/** Raised when the configured provider cannot serve what was asked; callers degrade or report it. */
export class ModelUnavailableError extends Error {
  readonly code = 'MODEL_UNAVAILABLE';
}

type Env = Record<string, string | undefined>;
type Tier = 'fast' | 'strong';

/** Each direct vendor's stand-ins for another vendor's model, by size. */
const STAND_INS: Record<DirectVendor, Record<Tier, string>> = {
  openai: { fast: 'gpt-5-mini', strong: 'gpt-5.6-terra' },
  anthropic: { fast: 'claude-haiku-5.5', strong: 'claude-sonnet-5' },
  google: { fast: 'gemini-3.1-flash-lite', strong: 'gemini-3.5-flash' },
};

const tierOf = (model: string): Tier => (/(lite|mini|nano|haiku|flash|luna)/i.test(model) ? 'fast' : 'strong');
const val = (env: Env, name: string) => env[name]?.trim() || null;
const split = (id: string) => {
  const at = id.indexOf('/');
  return at < 0 ? { vendor: '', model: id } : { vendor: id.slice(0, at), model: id.slice(at + 1) };
};

function direct(vendor: DirectVendor, env: Env) {
  const apiKey = val(env, DIRECT_KEYS[vendor]) ?? undefined;
  if (vendor === 'openai') return createOpenAI({ apiKey });
  if (vendor === 'anthropic') return createAnthropic({ apiKey });
  return createGoogleGenerativeAI({ apiKey });
}

const openrouter = (env: Env) =>
  createOpenAICompatible({ name: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', apiKey: val(env, 'OPENROUTER_API_KEY') ?? undefined });

const compatible = (env: Env) =>
  createOpenAICompatible({ name: 'compatible', baseURL: val(env, 'AI_BASE_URL') ?? '', apiKey: val(env, 'AI_API_KEY') ?? undefined });

/** The model an override names for this size, if any. */
const override = (env: Env, tier: Tier) => val(env, tier === 'fast' ? 'AI_MODEL_FAST' : 'AI_MODEL_STRONG');

/** Whether `vendor/model` ids of this vendor are served by that vendor's own model, not a stand-in. */
export function servesVendor(vendor: string, env: Env = process.env): boolean {
  const p = aiProvider(env);
  if (p.kind === 'gateway') return true;
  if (p.kind === 'direct') return vendor in DIRECT_KEYS && p.vendors.includes(vendor as DirectVendor);
  return false;
}

export function languageModel(id: string, env: Env = process.env): LanguageModel {
  const p = aiProvider(env);
  const { vendor, model } = split(id);
  const tier = tierOf(model);
  switch (p.kind) {
    case 'gateway':
      return gateway.languageModel(id);
    case 'openrouter':
      return openrouter(env).chatModel(override(env, tier) ?? id);
    case 'compatible': {
      const chosen = override(env, tier) ?? override(env, tier === 'fast' ? 'strong' : 'fast');
      if (!chosen) throw new ModelUnavailableError('Set AI_MODEL_FAST and AI_MODEL_STRONG to the models your AI_BASE_URL server runs.');
      return compatible(env).chatModel(chosen);
    }
    case 'direct': {
      if (p.vendors.includes(vendor as DirectVendor)) return direct(vendor as DirectVendor, env).languageModel(model);
      return direct(p.vendors[0], env).languageModel(override(env, tier) ?? STAND_INS[p.vendors[0]][tier]);
    }
    case 'none':
      throw new ModelUnavailableError('No AI provider is configured (docs/platform/ai-providers.md).');
  }
}

/** The embedding model; ask for EMBEDDING_DIM dimensions with `embeddingOptions()`. */
export function embeddingModel(id: string, env: Env = process.env): EmbeddingModel {
  const p = aiProvider(env);
  switch (p.kind) {
    case 'gateway':
      return gateway.embeddingModel(id);
    case 'openrouter':
      return openrouter(env).embeddingModel(val(env, 'AI_EMBEDDING_MODEL') ?? id);
    case 'compatible': {
      const chosen = val(env, 'AI_EMBEDDING_MODEL');
      if (!chosen) throw new ModelUnavailableError('Set AI_EMBEDDING_MODEL to an embedding model your AI_BASE_URL server runs.');
      return compatible(env).embeddingModel(chosen);
    }
    case 'direct':
      if (p.vendors.includes('openai')) return direct('openai', env).embeddingModel(val(env, 'AI_EMBEDDING_MODEL') ?? split(id).model);
      if (p.vendors.includes('google')) return direct('google', env).embeddingModel(val(env, 'AI_EMBEDDING_MODEL') ?? 'gemini-embedding-001');
      throw new ModelUnavailableError('Embeddings need OPENAI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY; Anthropic has no embedding model.');
    case 'none':
      throw new ModelUnavailableError('No AI provider is configured (docs/platform/ai-providers.md).');
  }
}

/** Provider options that make every embedding model answer with EMBEDDING_DIM dimensions. */
export const embeddingOptions = () => ({
  openai: { dimensions: EMBEDDING_DIM },
  google: { outputDimensionality: EMBEDDING_DIM },
  openrouter: { dimensions: EMBEDDING_DIM },
  compatible: { dimensions: EMBEDDING_DIM },
});

export function imageModel(id: string, env: Env = process.env): ImageModel {
  const p = aiProvider(env);
  if (p.kind === 'gateway') return gateway.imageModel(id);
  if (p.kind === 'direct' && p.vendors.includes('openai')) {
    const { vendor, model } = split(id);
    return direct('openai', env).imageModel(vendor === 'openai' ? model : 'gpt-image-1.5');
  }
  throw new ModelUnavailableError('Image generation needs AI Gateway or OPENAI_API_KEY.');
}
