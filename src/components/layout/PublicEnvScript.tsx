import { connection } from 'next/server';
import { appUrl } from '@/lib/app-url';
import { PUBLIC_ENV_ELEMENT_ID, publicEnv, serializePublicEnv } from '@/lib/public-env';

/**
 * The browser's copy of the public configuration (lib/public-env.ts), as a JSON block in <head>.
 * It is read per request, never prerendered, so a restart with new values serves them at once. A
 * data block rather than a script: nothing executes, and the browser reads it on first use.
 */
export async function PublicEnvScript() {
  await connection();
  const env = publicEnv();
  let resolvedAppUrl = env.appUrl;
  try {
    resolvedAppUrl = appUrl();
  } catch {
    // Unset in production off Vercel: the startup env check reports it; the browser uses its origin.
  }
  return (
    <script
      id={PUBLIC_ENV_ELEMENT_ID}
      type="application/json"
      dangerouslySetInnerHTML={{ __html: serializePublicEnv({ ...env, appUrl: resolvedAppUrl }) }}
    />
  );
}
