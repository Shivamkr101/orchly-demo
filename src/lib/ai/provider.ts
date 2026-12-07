/**
 * Which AI provider an environment uses, without loading any client (lib/env and the Status page read
 * it). AI_PROVIDER names one; unset, the first configured wins: an AI Gateway key, OpenRouter, direct
 * vendor keys, an OpenAI-compatible server, then AI Gateway through Vercel's own token on Vercel.
 */
type Env = Record<string, string | undefined>;

export type DirectVendor = 'openai' | 'anthropic' | 'google';

export const DIRECT_KEYS: Record<DirectVendor, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
};

export const AI_PROVIDERS = ['gateway', 'openrouter', 'openai', 'anthropic', 'google', 'compatible'] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

export type AiProvider =
  | { kind: 'gateway' | 'openrouter' | 'compatible' | 'none' }
  /** Direct keys; the first vendor stands in for models of vendors without a key. */
  | { kind: 'direct'; vendors: DirectVendor[] };

const set = (env: Env, name: string) => Boolean(env[name]?.trim());
const VENDORS = Object.keys(DIRECT_KEYS) as DirectVendor[];

/** Whether a named provider has what it needs. */
export function aiProviderConfigured(name: AiProviderName, env: Env = process.env): boolean {
  switch (name) {
    case 'gateway': return set(env, 'AI_GATEWAY_API_KEY') || env.VERCEL === '1';
    case 'openrouter': return set(env, 'OPENROUTER_API_KEY');
    case 'compatible': return set(env, 'AI_BASE_URL');
    default: return set(env, DIRECT_KEYS[name]);
  }
}

export function aiProvider(env: Env = process.env): AiProvider {
  const named = env.AI_PROVIDER?.trim() as AiProviderName | undefined;
  const withKeys = VENDORS.filter((v) => set(env, DIRECT_KEYS[v]));
  const directFirst = (first?: DirectVendor): AiProvider => ({ kind: 'direct', vendors: first ? [first, ...withKeys.filter((v) => v !== first)] : withKeys });

  if (named && AI_PROVIDERS.includes(named)) {
    if (named === 'gateway' || named === 'openrouter' || named === 'compatible') return { kind: named };
    return directFirst(named);
  }
  if (set(env, 'AI_GATEWAY_API_KEY')) return { kind: 'gateway' };
  if (set(env, 'OPENROUTER_API_KEY')) return { kind: 'openrouter' };
  if (withKeys.length) return directFirst();
  if (set(env, 'AI_BASE_URL')) return { kind: 'compatible' };
  if (env.VERCEL === '1') return { kind: 'gateway' };
  return { kind: 'none' };
}
