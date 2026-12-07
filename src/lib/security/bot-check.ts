/**
 * Refuse automated traffic on browser routes that spend model credits: rate limits cannot tell a
 * person from a script driving a stolen session, Turnstile can. A protected route answers 403
 * `code: 'human_check'` until the user holds a human pass (human-check-client.ts solves and retries).
 * The public API and MCP are for programs and are never checked here.
 */
import { cookies } from 'next/headers';
import { HUMAN_CHECK_CODE } from './human-check-code';
import { humanPassCookieName, humanPassKey, verifyHumanPass } from './human-pass';
import { turnstileConfigured, turnstileSecret } from './turnstile';

/** A 403 when this user has no valid human pass, otherwise null. Off when Turnstile is not configured. */
export async function rejectBots(userId: string): Promise<Response | null> {
  if (!turnstileConfigured()) return null;
  const jar = await cookies();
  const pass = jar.get(humanPassCookieName(true))?.value ?? jar.get(humanPassCookieName(false))?.value;
  if (verifyHumanPass(humanPassKey(turnstileSecret()!), pass, userId)) return null;
  return Response.json({ error: 'Confirm you are human to continue.', code: HUMAN_CHECK_CODE }, { status: 403 });
}
