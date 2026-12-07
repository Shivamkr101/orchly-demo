/**
 * The public configuration (what the browser may see), read at run time so one build serves any
 * install. The server reads process.env on every call; the browser reads the JSON the root layout
 * renders (PublicEnvScript). Next inlines a literal read of a NEXT_PUBLIC_ variable at build time,
 * so code reads these through here (a test enforces it). docs/platform/deployment-and-ci.md.
 */
import { z } from 'zod';
import { googleSigninClient } from '@/lib/auth/google-signin-client';

const optional = z
  .string()
  .optional()
  .transform((v) => v?.trim() || undefined);

const publicEnvSchema = z.object({
  supabaseUrl: z.string().trim().default(''),
  /** The browser's Supabase key: the publishable key, or the legacy anon key. */
  supabaseKey: z.string().trim().default(''),
  /** This install's public URL. Optional here: appUrl() resolves the fallbacks. */
  appUrl: optional,
  /** Public API base shown on the API keys page, e.g. https://api.orchly.ai. */
  apiBaseUrl: optional,
  /** Host that serves the public API at /v1 and /mcp (src/proxy.ts). */
  apiHost: optional.transform((v) => v ?? 'api.orchly.ai'),
  posthogKey: optional,
  posthogHost: optional.transform((v) => (v ?? 'https://us.i.posthog.com').replace(/\/+$/, '')),
  turnstileSiteKey: optional,
  /** Whether a Google sign-in client is set, so the sign-in pages offer Google. Never the client itself. */
  googleSignin: z.boolean().default(false),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

/**
 * Each field's environment variables, the first one set wins. The NEXT_PUBLIC_ names are kept so
 * existing installs work. Supabase's publishable key is what its Vercel integration sets; the anon
 * key is the legacy name for the same role.
 */
const PUBLIC_ENV_NAMES = {
  supabaseUrl: 'NEXT_PUBLIC_SUPABASE_URL',
  supabaseKey: ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  appUrl: 'NEXT_PUBLIC_APP_URL',
  apiBaseUrl: 'NEXT_PUBLIC_API_BASE_URL',
  apiHost: 'NEXT_PUBLIC_API_HOST',
  posthogKey: 'NEXT_PUBLIC_POSTHOG_KEY',
  posthogHost: 'NEXT_PUBLIC_POSTHOG_HOST',
  turnstileSiteKey: 'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
} as const satisfies Record<Exclude<keyof PublicEnv, 'googleSignin'>, string | readonly string[]>;

/** The id of the JSON block the root layout renders and the browser reads. */
export const PUBLIC_ENV_ELEMENT_ID = 'orchly-public-env';

/**
 * The raw values by field name. Keys are looked up through a variable, which Next does not inline,
 * so the server sees the environment it runs in rather than the one it was built in.
 */
function rawFrom(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const raw: Record<string, string | undefined> = {};
  for (const [field, names] of Object.entries(PUBLIC_ENV_NAMES)) {
    raw[field] = (typeof names === 'string' ? [names] : names).map((name) => env[name]).find((v) => v?.trim());
  }
  return raw;
}

export function publicEnvFrom(env: Record<string, string | undefined>): PublicEnv {
  return publicEnvSchema.parse({ ...rawFrom(env), googleSignin: googleSigninClient(env) !== null });
}

let browserCache: PublicEnv | null = null;

function readBrowser(): PublicEnv {
  if (browserCache) return browserCache;
  const text = document.getElementById(PUBLIC_ENV_ELEMENT_ID)?.textContent;
  let raw: unknown = {};
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    // A malformed block is treated as absent: the fields' defaults apply and Supabase reports itself.
  }
  const parsed = publicEnvSchema.safeParse(raw);
  const env = parsed.success ? parsed.data : publicEnvSchema.parse({});
  // Only a block that was actually rendered is cached, so a read made before it is parsed retries.
  if (text) browserCache = env;
  return env;
}

/** The public configuration, on the server and in the browser. */
export function publicEnv(): PublicEnv {
  return typeof window === 'undefined' ? publicEnvFrom(process.env) : readBrowser();
}

/** The JSON the root layout renders, safe inside a <script> element. */
export function serializePublicEnv(env: PublicEnv): string {
  return JSON.stringify(env).replace(/</g, '\\u003c');
}

/** Test hook. */
export function __resetPublicEnvForTests() {
  browserCache = null;
}
