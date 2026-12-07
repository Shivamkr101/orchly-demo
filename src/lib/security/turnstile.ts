/**
 * Cloudflare Turnstile: the bot check on routes that spend model credits from a browser
 * session. It works on every host, unlike Vercel BotID. Without both keys the check is off, which
 * the startup env check warns about.
 */
import { publicEnv } from '@/lib/public-env';
import { appUrl } from '@/lib/app-url';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** The widget's action, checked on verify so a token minted for another page or site is refused. */
const TURNSTILE_ACTION = 'human_check';

export function turnstileSecret(): string | null {
  return process.env.TURNSTILE_SECRET_KEY?.trim() || null;
}

export function turnstileConfigured(): boolean {
  return Boolean(turnstileSecret() && publicEnv().turnstileSiteKey);
}

interface SiteverifyResult {
  success: boolean;
  action?: string;
  hostname?: string;
  metadata?: { result_with_testing_key?: boolean };
}

/** Whether Cloudflare accepts `token` as a fresh solve of our widget on our host. */
export async function verifyTurnstileToken(token: string): Promise<boolean> {
  const secret = turnstileSecret();
  if (!secret || !token) return false;
  const form = new URLSearchParams({ secret, response: token });
  const res = await fetch(SITEVERIFY, { method: 'POST', body: form, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return false;
  const result = (await res.json()) as SiteverifyResult;
  if (!result.success) return false;
  // Cloudflare's test keys pass any token, with no action and hostname "example.com": development only.
  if (result.metadata?.result_with_testing_key) return process.env.NODE_ENV !== 'production';
  return result.action === TURNSTILE_ACTION && result.hostname === new URL(appUrl()).hostname;
}
