/**
 * When an AI call failed because of how this install's AI is set up (no credit left, a key the
 * provider refuses), the sentence that tells the person running the install what to fix. Anything a
 * retry may fix (timeouts, rate limits, outages) is not a setup problem and returns null.
 *
 * Only self-hosted installs show it: on Orchly Cloud the account is ours, not the reader's.
 */
import { aiProvider, type AiProvider } from './provider';

const VENDOR_NAMES = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google' } as const;

function providerName(p: AiProvider): string {
  switch (p.kind) {
    case 'gateway': return 'Vercel AI Gateway';
    case 'openrouter': return 'OpenRouter';
    case 'compatible': return 'your AI server';
    case 'direct': return VENDOR_NAMES[p.vendors[0]] ?? 'your AI provider';
    default: return 'your AI provider';
  }
}

// Billing refusals across providers: Vercel and OpenRouter answer 402, OpenAI says "insufficient_quota".
const NO_CREDIT = /insufficient[ _-]?(funds|credits?|balance|quota)|out of credits?|credit balance|exceeded your current quota|billing/i;

/** The error, its causes, and the last attempt inside a retry wrapper (the AI SDK's RetryError). */
function chain(error: unknown): Array<{ status?: number; name?: string; message: string }> {
  const out: Array<{ status?: number; name?: string; message: string }> = [];
  let e: unknown = error;
  for (let i = 0; i < 6 && e && typeof e === 'object'; i++) {
    const o = e as { statusCode?: unknown; status?: unknown; name?: unknown; message?: unknown; cause?: unknown; lastError?: unknown };
    const status = typeof o.statusCode === 'number' ? o.statusCode : typeof o.status === 'number' ? o.status : undefined;
    out.push({ status, name: typeof o.name === 'string' ? o.name : undefined, message: typeof o.message === 'string' ? o.message : '' });
    e = o.lastError ?? o.cause;
  }
  return out;
}

export function aiSetupProblem(error: unknown, provider: AiProvider = aiProvider()): string | null {
  const links = chain(error);
  const name = providerName(provider);
  if (links.some((l) => l.status === 402 || NO_CREDIT.test(l.message))) {
    return provider.kind === 'gateway'
      ? 'Vercel AI Gateway has no credit left for this install. In your Vercel dashboard, open AI Gateway and add credit, then try again.'
      : `${name} refused the request for billing: the account has no credit or quota left. Add credit with ${name}, then try again.`;
  }
  if (links.some((l) => l.status === 401 || l.name === 'GatewayAuthenticationError')) {
    return `${name} refused this install's key. Check the AI key in this install's environment (Settings, Status lists what is set), then try again.`;
  }
  return null;
}
