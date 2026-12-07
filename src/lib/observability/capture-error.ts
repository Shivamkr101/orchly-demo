/**
 * Server errors to PostHog Error Tracking, from the global hooks and a few handled-but-important
 * catch blocks. Off without a PostHog token, and never throws: reporting an error must not become a
 * second one. Each event is sent before returning (captureExceptionImmediate): a serverless function
 * can be frozen right after its response, losing anything queued.
 */
import { publicEnv } from '@/lib/public-env';
import type { PostHog } from 'posthog-node';

export interface ErrorContext {
  /** Where it happened: 'request', 'inngest', 'agent-run', 'billing'... Filterable in PostHog. */
  source: string;
  /** The person as the browser identifies them (user id). Never an email. */
  distinctId?: string | null;
  workspaceId?: string | null;
  [key: string]: string | number | boolean | null | undefined;
}

const token = publicEnv().posthogKey;

// One client per process, shared through globalThis for the same reason as lib/ai/tracing.ts.
const shared = globalThis as typeof globalThis & { __posthogServer?: Promise<PostHog | null> };

function client(): Promise<PostHog | null> {
  if (!token) return Promise.resolve(null);
  shared.__posthogServer ??= import('posthog-node')
    .then(({ PostHog }) => new PostHog(token, {
      host: publicEnv().posthogHost,
      flushAt: 1,
      flushInterval: 0,
    }))
    .catch(() => null);
  return shared.__posthogServer;
}

const SECRETS: [RegExp, string][] = [
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, '[jwt]'],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [redacted]'],
  [/\b(?:sk-|sk_|pk_|rk_|phc_|phx_|whsec_|polar_|re_|ghp_|gho_|xox[abp]-)[\w-]{12,}/g, '[key]'],
  [/\b([\w-]*(?:api[_-]?key|token|secret|password|passwd|signature|authorization)[\w-]*)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi, '$1$2[redacted]'],
  [/(\w+:\/\/)[^\s:/@]+:[^\s@/]+@/g, '$1[redacted]@'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
];

export function redact(text: string): string {
  return SECRETS.reduce((s, [re, sub]) => s.replace(re, sub), text);
}

function sanitize(error: unknown): Error {
  const src = error instanceof Error ? error : new Error(typeof error === 'string' ? error : safeJson(error));
  const clean = new Error(redact(src.message));
  clean.name = src.name;
  clean.stack = src.stack ? redact(src.stack) : undefined;
  return clean;
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

export async function captureServerError(error: unknown, context: ErrorContext): Promise<void> {
  try {
    const ph = await client();
    if (!ph) return;
    const { distinctId, workspaceId, ...rest } = context;
    const properties: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(rest)) {
      if (v === null || v === undefined) continue;
      properties[k] = typeof v === 'string' ? redact(v).slice(0, 500) : v;
    }
    if (workspaceId) properties.workspace_id = workspaceId;
    // No person: the event stays personless instead of creating a profile per error.
    if (!distinctId) properties.$process_person_profile = false;
    await ph.captureExceptionImmediate(sanitize(error), distinctId || undefined, properties);
  } catch {
    // Reporting is best effort.
  }
}
