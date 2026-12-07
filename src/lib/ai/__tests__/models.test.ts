import { describe, expect, it } from 'vitest';
import { aiProvider } from '../provider';
import { embeddingModel, imageModel, languageModel, ModelUnavailableError, servesVendor } from '../models';

const served = (m: unknown) => {
  const { provider, modelId } = m as { provider: string; modelId: string };
  return `${provider.split('.')[0]} ${modelId}`;
};

describe('aiProvider', () => {
  it('uses the named provider, else the first configured one', () => {
    expect(aiProvider({})).toEqual({ kind: 'none' });
    expect(aiProvider({ VERCEL: '1' })).toEqual({ kind: 'gateway' });
    expect(aiProvider({ VERCEL: '1', OPENAI_API_KEY: 'k' })).toEqual({ kind: 'direct', vendors: ['openai'] });
    expect(aiProvider({ OPENROUTER_API_KEY: 'k', OPENAI_API_KEY: 'k' })).toEqual({ kind: 'openrouter' });
    expect(aiProvider({ AI_GATEWAY_API_KEY: 'k', OPENROUTER_API_KEY: 'k' })).toEqual({ kind: 'gateway' });
    expect(aiProvider({ AI_BASE_URL: 'http://ollama:11434/v1' })).toEqual({ kind: 'compatible' });
    expect(aiProvider({ AI_PROVIDER: 'anthropic', OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' })).toEqual({ kind: 'direct', vendors: ['anthropic', 'openai'] });
  });
});

describe('languageModel', () => {
  it('serves vendor/model ids through Gateway and OpenRouter as they are', () => {
    expect(served(languageModel('google/gemini-3.1-flash-lite', { AI_GATEWAY_API_KEY: 'k' }))).toBe('gateway google/gemini-3.1-flash-lite');
    expect(served(languageModel('anthropic/claude-sonnet-5', { OPENROUTER_API_KEY: 'k' }))).toBe('openrouter anthropic/claude-sonnet-5');
  });

  it('uses a vendor key for its own models and a stand-in of the same size for the rest', () => {
    const env = { OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' };
    expect(served(languageModel('anthropic/claude-sonnet-5', env))).toBe('anthropic claude-sonnet-5');
    expect(served(languageModel('google/gemini-3.1-flash-lite', env))).toBe('openai gpt-5-mini');
    expect(served(languageModel('deepseek/deepseek-v4-pro', env))).toBe('openai gpt-5.6-terra');
    expect(served(languageModel('google/gemini-3.1-flash-lite', { ...env, AI_MODEL_FAST: 'gpt-5-nano' }))).toBe('openai gpt-5-nano');
  });

  it('runs the configured models on an OpenAI-compatible server, and says what is missing', () => {
    const env = { AI_BASE_URL: 'http://ollama:11434/v1', AI_MODEL_FAST: 'llama3.2', AI_MODEL_STRONG: 'qwen3:32b' };
    expect(served(languageModel('google/gemini-3.1-flash-lite', env))).toBe('compatible llama3.2');
    expect(served(languageModel('anthropic/claude-sonnet-5', env))).toBe('compatible qwen3:32b');
    expect(() => languageModel('openai/gpt-5-mini', { AI_BASE_URL: 'http://x/v1' })).toThrow(ModelUnavailableError);
    expect(() => languageModel('openai/gpt-5-mini', {})).toThrow(ModelUnavailableError);
  });

  it('serves a vendor only through Gateway or that vendor key', () => {
    expect(servesVendor('anthropic', { AI_GATEWAY_API_KEY: 'k' })).toBe(true);
    expect(servesVendor('anthropic', { ANTHROPIC_API_KEY: 'k' })).toBe(true);
    expect(servesVendor('anthropic', { OPENAI_API_KEY: 'k' })).toBe(false);
    expect(servesVendor('anthropic', { OPENROUTER_API_KEY: 'k' })).toBe(false);
  });
});

describe('embeddings and images', () => {
  it('embeds with OpenAI, else Google, and never with Anthropic alone', () => {
    expect(served(embeddingModel('openai/text-embedding-3-small', { OPENAI_API_KEY: 'k' }))).toBe('openai text-embedding-3-small');
    expect(served(embeddingModel('openai/text-embedding-3-small', { GOOGLE_GENERATIVE_AI_API_KEY: 'k' }))).toBe('google gemini-embedding-001');
    expect(() => embeddingModel('openai/text-embedding-3-small', { ANTHROPIC_API_KEY: 'k' })).toThrow(ModelUnavailableError);
  });

  it('makes images through Gateway or an OpenAI key', () => {
    expect(served(imageModel('openai/gpt-image-1.5', { OPENAI_API_KEY: 'k' }))).toBe('openai gpt-image-1.5');
    expect(() => imageModel('openai/gpt-image-1.5', { ANTHROPIC_API_KEY: 'k' })).toThrow(ModelUnavailableError);
  });
});
