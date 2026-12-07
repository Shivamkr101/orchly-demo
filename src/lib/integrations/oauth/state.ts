/**
 * The OAuth `state`: which provider, workspace and user a connect flow is for, HMAC-signed with
 * OAUTH_STATE_SECRET so the callback can trust it without storing anything. Ten minutes to live.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
/** Clock skew between the instance that signed the state and the one that checks it. */
const GRACE_MS = 30_000;

export interface OAuthState {
  provider: string;
  workspaceId: string;
  workspaceSlug: string | null;
  userId: string;
  /** Where the callback page sends the user back to inside onboarding, when it started there. */
  onboardingStep?: string;
  onboarding?: boolean;
}

interface Payload {
  p: string;
  ws: string;
  wss: string | null;
  u: string;
  i: string;
  exp: number;
  onboarding?: true;
  step?: string;
}

export function oauthStateSecret(): string | null {
  return process.env.OAUTH_STATE_SECRET?.trim() || null;
}

const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');

export function signOAuthState(secret: string, state: OAuthState, now = Date.now()): string {
  const payload: Payload = {
    p: state.provider,
    ws: state.workspaceId,
    wss: state.workspaceSlug,
    u: state.userId,
    i: randomUUID(),
    exp: now + OAUTH_STATE_TTL_MS,
    ...(state.onboarding ? { onboarding: true as const } : {}),
    ...(state.onboardingStep ? { step: state.onboardingStep } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(secret, encoded)}`;
}

export type OAuthStateCheck = { ok: true; state: OAuthState } | { ok: false; error: string };

export function verifyOAuthState(secret: string, raw: string | null | undefined, now = Date.now()): OAuthStateCheck {
  const [encoded, signature, ...rest] = (raw ?? '').split('.');
  if (!encoded || !signature || rest.length) return { ok: false, error: 'Invalid state parameter' };
  const expected = Buffer.from(sign(secret, encoded));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, error: 'Invalid state parameter' };

  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Payload;
  } catch {
    return { ok: false, error: 'Invalid state parameter' };
  }
  if (typeof payload.exp !== 'number' || now > payload.exp + GRACE_MS) {
    return { ok: false, error: 'This connection attempt has expired. Please try again.' };
  }
  if (!payload.p || !payload.ws || !payload.u) return { ok: false, error: 'Invalid state parameter' };
  return {
    ok: true,
    state: {
      provider: payload.p,
      workspaceId: payload.ws,
      workspaceSlug: payload.wss ?? null,
      userId: payload.u,
      onboarding: payload.onboarding === true,
      onboardingStep: payload.step,
    },
  };
}
