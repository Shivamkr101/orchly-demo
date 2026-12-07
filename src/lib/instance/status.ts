/**
 * What the owner of a self-hosted install sees on Settings, Install: whether the services it runs on
 * answer, and which optional features its environment turns on, naming the variables a feature still
 * needs. Values are never returned, only names.
 */
import { BUILD } from '@edition/build';
import { analyticsCheck } from '@/lib/analytics/health';
import { getRedis } from '@/lib/cache/redis-cache';
import { googleSigninClient } from '@/lib/auth/google-signin-client';
import { envClient, googleClient } from '@/lib/integrations/oauth/credentials';
import { savedResultsAvailable } from '@/lib/results/availability';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { supabaseCheck } from '@/lib/supabase/health';
import { webDataVendor } from '@/lib/web-data/vendor';
import { aiProvider } from '@/lib/ai/provider';
import { deployPath } from '@/lib/telemetry/install-ping';
import { updateContact, type UpdateContact } from '@/lib/telemetry/update-contacts';
import packageJson from '../../../package.json';

type Env = Record<string, string | undefined>;

interface ServiceStatus {
  id: string;
  label: string;
  ok: boolean;
  /** Why it is not ok, or what to do next. */
  detail?: string;
}

export interface FeatureStatus {
  id: string;
  label: string;
  ready: boolean;
  /** The product's main screens stay empty without it, so the app asks the owner to set it up. */
  core: boolean;
  /** Works, with less than a configured service would give. */
  limited: boolean;
  /** The variables to set before it works; empty when ready. */
  needs: string[];
  detail?: string;
}

export interface InstallStatus {
  version: string;
  edition: string;
  deployPath: string;
  savedResults: boolean;
  /** Where release and security emails go; null until the owner subscribes. */
  updates: UpdateContact | null;
  services: ServiceStatus[];
  features: FeatureStatus[];
}

const TIMEOUT_MS = 5000;
const set = (env: Env, name: string) => Boolean(env[name]?.trim());
const longEnough = (env: Env, name: string) => (env[name]?.trim().length ?? 0) >= 32;

/** Missing variables of a group that has to be set together. */
const missing = (env: Env, names: string[]) => names.filter((n) => !set(env, n));

/** Optional features by what turns them on (.env.example lists every variable). */
export function featureStatus(env: Env = process.env): FeatureStatus[] {
  const oauthState = longEnough(env, 'OAUTH_STATE_SECRET') ? [] : ['OAUTH_STATE_SECRET'];
  const google = (product: 'search_console' | 'analytics') =>
    googleClient(product, env) ? oauthState : ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', ...oauthState];
  const features: (Omit<FeatureStatus, 'ready' | 'core' | 'limited'> & Partial<Pick<FeatureStatus, 'core' | 'limited'>>)[] = [
    ai(env),
    { id: 'ai-visibility', label: 'AI Visibility and Shopping answers (Bright Data)', core: true, needs: missing(env, ['BRIGHTDATA_API_KEY']) },
    webData(env),
    { id: 'google-signin', label: 'Sign in with Google', needs: googleSigninClient(env) ? [] : ['GOOGLE_SIGNIN_CLIENT_ID', 'GOOGLE_SIGNIN_CLIENT_SECRET'] },
    { id: 'search-console', label: 'Google Search Console', needs: google('search_console') },
    { id: 'ga4', label: 'Google Analytics 4', needs: google('analytics') },
    { id: 'bing', label: 'Bing Webmaster Tools', needs: envClient('BING_WEBMASTER', env) ? oauthState : ['BING_WEBMASTER_CLIENT_ID', 'BING_WEBMASTER_CLIENT_SECRET', ...oauthState] },
    {
      id: 'credentials',
      label: 'Storing integration credentials (CMS, API keys)',
      needs: longEnough(env, 'SECRETS_ENCRYPTION_KEY') || longEnough(env, 'OUTREACH_ENCRYPTION_KEY') ? [] : ['SECRETS_ENCRYPTION_KEY'],
    },
    { id: 'email', label: 'Invitation and notification emails', needs: missing(env, ['RESEND_API_KEY']) },
    { id: 'keyword-data', label: 'Keyword and SERP data (DataForSEO)', needs: missing(env, ['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD']) },
    { id: 'bot-protection', label: 'Bot protection on credit-spending actions (Turnstile)', needs: missing(env, ['TURNSTILE_SECRET_KEY', 'NEXT_PUBLIC_TURNSTILE_SITE_KEY']) },
    {
      id: 'tracing',
      label: 'Traces to an OpenTelemetry collector',
      needs: set(env, 'OTEL_EXPORTER_OTLP_ENDPOINT') || set(env, 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT') ? [] : ['OTEL_EXPORTER_OTLP_ENDPOINT'],
    },
  ];
  return features.map((f) => ({ core: false, limited: false, ...f, ready: f.needs.length === 0 }));
}

const AI_NAMES = { gateway: 'Vercel AI Gateway', openrouter: 'OpenRouter', compatible: 'OpenAI-compatible server' } as const;
const VENDOR_NAMES = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google' } as const;

/** The AI provider in use, and what it cannot do (docs/platform/ai-providers.md). */
function ai(env: Env): Omit<FeatureStatus, 'ready'> {
  const p = aiProvider(env);
  const base = { id: 'ai', label: 'AI analysis', core: true };
  if (p.kind === 'none') return { ...base, limited: false, needs: ['AI_GATEWAY_API_KEY, OPENROUTER_API_KEY or OPENAI_API_KEY'] };
  // On Vercel, AI Gateway authenticates with the project's OIDC token.
  if (p.kind !== 'direct') {
    const gaps = p.kind === 'gateway' ? [] : ['the Claude AI Visibility engine needs ANTHROPIC_API_KEY'];
    return { ...base, needs: [], limited: gaps.length > 0, detail: [AI_NAMES[p.kind], ...gaps].join('. ') };
  }
  const gaps = [
    ...(p.vendors.includes('anthropic') ? [] : ['the Claude AI Visibility engine needs ANTHROPIC_API_KEY']),
    ...(p.vendors.includes('openai') || p.vendors.includes('google') ? [] : ['Brand Brain search and Perception grouping need OPENAI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY for embeddings']),
  ];
  const names = p.vendors.map((v) => VENDOR_NAMES[v]).join(', ');
  return { ...base, needs: [], limited: gaps.length > 0, detail: [`${names}; models of other vendors use ${VENDOR_NAMES[p.vendors[0]]} stand-ins`, ...gaps].join('. ') };
}

const WEB_DATA_NAMES = { 'context-dev': 'Context.dev', firecrawl: 'Firecrawl', brightdata: 'Bright Data Web Unlocker', builtin: 'Built-in' } as const;

/** Reading websites (onboarding, Brand Brain, cited pages) and web search: always on, limited without a provider. */
function webData(env: Env): Omit<FeatureStatus, 'ready'> {
  const vendor = webDataVendor(env);
  const base = { id: 'web-data', label: 'Reading websites and web search', core: false, needs: [] };
  if (vendor === 'builtin') {
    return {
      ...base,
      limited: true,
      detail: 'Built-in: reads pages with a plain fetch. For sites that need JavaScript or block bots, and for web search, set CONTEXT_DEV_API_KEY, FIRECRAWL_API_KEY or BRIGHTDATA_UNLOCKER_ZONE.',
    };
  }
  const noSearch = vendor === 'brightdata' && !set(env, 'BRIGHTDATA_SERP_ZONE');
  return { ...base, limited: noSearch, detail: `${WEB_DATA_NAMES[vendor]}${noSearch ? '. Web search needs BRIGHTDATA_SERP_ZONE.' : ''}` };
}

async function check(id: string, label: string, run: () => Promise<void>): Promise<ServiceStatus> {
  try {
    await run();
    return { id, label, ok: true };
  } catch (e) {
    return { id, label, ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** The services the app runs on, each checked once now. */
async function serviceStatus(env: Env = process.env): Promise<ServiceStatus[]> {
  const store = analyticsCheck(TIMEOUT_MS);
  const live = await Promise.all([
    check('supabase', 'Supabase (database, sign-in, storage)', () => supabaseCheck(TIMEOUT_MS)),
    check(store.name, store.name === 'clickhouse' ? 'ClickHouse (analytics)' : 'Tinybird (analytics)', store.run),
    check('redis', 'Redis (caches, rate limits)', async () => {
      const redis = getRedis();
      if (!redis) throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not set');
      await redis.ping();
    }),
  ]);
  // Inngest calls the app, not the other way round, so the keys are what can be checked from here.
  const inngestMissing = missing(env, ['INNGEST_EVENT_KEY', 'INNGEST_SIGNING_KEY']);
  const inngest: ServiceStatus = inngestMissing.length
    ? { id: 'inngest', label: 'Inngest (background jobs)', ok: false, detail: `${inngestMissing.join(' and ')} not set` }
    : { id: 'inngest', label: 'Inngest (background jobs)', ok: true, detail: 'Keys set. Inngest must have this app synced at /api/inngest.' };
  return [...live, inngest];
}

export async function installStatus(): Promise<InstallStatus> {
  const [updates, services] = await Promise.all([updateContact(getSupabaseAdmin()), serviceStatus()]);
  return {
    version: packageJson.version,
    edition: BUILD,
    deployPath: deployPath(),
    savedResults: savedResultsAvailable,
    updates,
    services,
    features: featureStatus(),
  };
}
