import { NextResponse } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { HUMAN_PASS_TTL_MS, humanPassCookieName, humanPassKey, issueHumanPass } from '@/lib/security/human-pass';
import { turnstileConfigured, turnstileSecret, verifyTurnstileToken } from '@/lib/security/turnstile';

export const dynamic = 'force-dynamic';

/**
 * POST /api/security/human-check  { token }  -> 204 with a human pass cookie.
 *
 * Exchanges a solved Turnstile challenge for the pass that the credit-spending routes check
 * (lib/security/bot-check.ts). The pass names the signed-in user, so it is issued only to a session.
 */
export const POST = route({
  access: 'user', body: z.object({ token: z.string().catch('') }),
}, async ({ req, body, userId }) => {
  if (!turnstileConfigured()) throw new RouteError(404, 'Bot protection is not configured.');
  if (!(await verifyTurnstileToken(body.token))) throw new RouteError(403, 'The check did not pass. Try again.');

  const secure = req.nextUrl.protocol === 'https:';
  const res = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  res.cookies.set(humanPassCookieName(secure), issueHumanPass(humanPassKey(turnstileSecret()!), userId), {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(HUMAN_PASS_TTL_MS / 1000),
  });
  return res;
});
