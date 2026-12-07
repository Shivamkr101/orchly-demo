import { publicEnv, publicEnvFrom } from '@/lib/public-env';

/**
 * The app's public origin, for links that leave the app (emails, the Cloudflare Worker, tracking
 * snippets, OAuth returns). NEXT_PUBLIC_APP_URL first; on Vercel, the project's production domain;
 * in development, localhost. Anywhere else it throws rather than guess: a guess would send a
 * self-hosted install's links and tracking to someone else's server. In the browser it is the
 * value the server resolved (PublicEnvScript), else the page's own origin.
 */
export function appUrl(env?: Record<string, string | undefined>): string {
  if (!env && typeof window !== 'undefined') {
    return (publicEnv().appUrl ?? window.location.origin).replace(/\/+$/, '');
  }
  const source = env ?? process.env;
  const configured = publicEnvFrom(source).appUrl;
  if (configured) return configured.replace(/\/+$/, '');
  const vercel = source.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel}`;
  if (source.NODE_ENV !== 'production') return 'http://localhost:3000';
  throw new Error('NEXT_PUBLIC_APP_URL is not set: set it to this install\'s public URL, e.g. https://orchly.example.com');
}
