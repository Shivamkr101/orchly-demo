/**
 * The Content Security Policy for app pages (SEC-18), built per request from the public config so
 * a prebuilt image names its own Supabase and PostHog hosts. src/proxy.ts sends it; the headers
 * that do not depend on configuration stay in next.config.js.
 */
import type { PublicEnv } from '@/lib/public-env';

/**
 * Report-Only for now: violations show in the browser console without breaking anything, and it
 * becomes enforcing once real use shows it is complete (framing is already enforced on its own in
 * next.config.js). Hosts come from the code: Supabase (REST + realtime), PostHog, Featurebase,
 * Cal.com, SourceLoop, Affonso, the video hosts the editor embeds, and Turnstile. Fonts are
 * self-hosted by next/font, and Tinybird is only called from the server.
 */
export function reportOnlyCsp(env: Pick<PublicEnv, 'supabaseUrl' | 'posthogHost'>): string {
  const supabase = originOf(env.supabaseUrl);
  const supabaseWs = supabase.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
  const posthog = originOf(env.posthogHost);
  const assets = posthog.replace('://us.i.', '://us-assets.i.').replace('://eu.i.', '://eu-assets.i.');
  // A self-hosted or proxied PostHog has no separate assets host; naming it twice is noise.
  const posthogAssets = assets === posthog ? '' : assets;
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    // Next's inline bootstrap and the Cal.com loader are inline scripts; nonces would be the next step.
    `script-src 'self' 'unsafe-inline' https://do.featurebase.app https://*.featurebase.app https://app.cal.com https://cdn.affonso.io https://*.sourceloop.ai https://challenges.cloudflare.com ${posthogAssets}`,
    "style-src 'self' 'unsafe-inline' https://*.featurebase.app https://app.cal.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://*.featurebase.app",
    `connect-src 'self' ${supabase} ${supabaseWs} ${posthog} ${posthogAssets} https://*.featurebase.app https://app.cal.com https://*.sourceloop.ai https://*.affonso.io`,
    "frame-src 'self' https://challenges.cloudflare.com https://app.cal.com https://*.featurebase.app https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com https://fast.wistia.net",
    "media-src 'self' blob: https:",
    "worker-src 'self' blob:",
  ]
    .map((directive) => directive.replace(/ {2,}/g, ' ').trim())
    .join('; ');
}

/** The origin alone, so a value with a path or a stray character cannot inject a directive. */
function originOf(url: string): string {
  try {
    return url ? new URL(url).origin : '';
  } catch {
    return '';
  }
}
