/**
 * Runs in the browser before the app. The routes listed here spend model credits; each checks for a
 * human pass with rejectBots() (lib/security/bot-check.ts), and the wrapper installed here solves a
 * Turnstile challenge and retries when one is refused. A route checked on the server but missing
 * here fails with "confirm you are human" instead of recovering, so the two lists move together.
 * The site key comes from the config block in <head> (PublicEnvScript), parsed before any app script.
 */
import { installHumanCheck } from '@/lib/security/human-check-client';
import { publicEnv } from '@/lib/public-env';

const siteKey = publicEnv().turnstileSiteKey;

if (siteKey) {
  installHumanCheck(siteKey, [
    { path: '/api/agent-platform/chat', method: 'POST' },
    { path: '/api/ai/generate-image', method: 'POST' },
    { path: '/api/ai-visibility/discovery', method: 'POST' },
    { path: '/api/ai-visibility/topics/generate', method: 'POST' },
    { path: '/api/social-listening/generate-comment', method: 'POST' },
  ]);
}
