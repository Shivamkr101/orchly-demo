/**
 * The app origin to send a person back to after leaving for a third party (Polar checkout, Google
 * sign-in). Only the app's own origins qualify, so a return URL can never point somewhere a
 * request chose.
 */

import { appUrl } from '@/lib/app-url';

const STATIC_ORIGINS = ['http://localhost:3000'];

function originOf(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    // A malformed env value must not widen the list.
    return null;
  }
}

export function allowedAppOrigins(env: Record<string, string | undefined> = process.env): string[] {
  const out = [...STATIC_ORIGINS];
  const own = originOf(appUrl(env));
  if (own && !out.includes(own)) out.push(own);
  for (const key of ['NEXT_PUBLIC_APP_URL', 'APP_URL', 'FRONTEND_URL']) {
    const o = originOf(env[key]);
    if (o && !out.includes(o)) out.push(o);
  }
  return out;
}

/** `candidate` when it is one of the app's origins, otherwise the app's own URL (lib/app-url). */
export function appReturnOrigin(
  candidate: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  const o = originOf(candidate);
  if (o && allowedAppOrigins(env).includes(o)) return o;
  return originOf(appUrl(env)) ?? 'http://localhost:3000';
}
