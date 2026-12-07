import type { Instrumentation } from 'next';

/**
 * Registers OpenTelemetry tracing. Agent chat and runs (lib/ai/tracing.ts) go to PostHog LLM
 * analytics when a PostHog token is set; every span goes to any OTLP collector named by the standard
 * OTEL_EXPORTER_OTLP_ENDPOINT (or _TRACES_ENDPOINT) variables. Off when neither is configured: the
 * library's own default would export to localhost:4318 and fail on every batch.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  /*
   * Environment check (lib/env.ts): a production runtime missing a required variable stops here,
   * naming it; elsewhere it warns. Never during `next build` (CI builds with placeholders).
   */
  if (process.env.NEXT_PHASE !== 'phase-production-build') {
    (await import('@/lib/env')).reportServerEnv();
  }
  const [{ registerOTel }, { tracingProcessor }] = await Promise.all([import('@vercel/otel'), import('@/lib/ai/tracing')]);
  const otlp = Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim());
  const spanProcessors = [...(otlp ? ['auto' as const] : []), ...(tracingProcessor ? [tracingProcessor] : [])];
  if (!spanProcessors.length) return;
  registerOTel({ serviceName: process.env.OTEL_SERVICE_NAME?.trim() || 'orchly', spanProcessors });
}

/**
 * Errors a route, server action or render throws without catching, to PostHog Error Tracking
 * (lib/observability/capture-error.ts). The person is read from PostHog's own cookie, whose
 * distinct_id is the user id once the browser identified them.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest === 'string' && digest.startsWith('NEXT_')) return;
  const { captureServerError } = await import('@/lib/observability/capture-error');
  const url = new URL(request.path, 'http://localhost');
  const header = (name: string) => {
    const v = request.headers[name];
    return Array.isArray(v) ? v.join('; ') : v;
  };
  await captureServerError(error, {
    source: 'request',
    distinctId: posthogDistinctId(header('cookie')),
    workspaceId: header('x-workspace-id') || url.searchParams.get('workspaceId') || url.searchParams.get('workspace_id'),
    path: url.pathname,
    method: request.method,
    route: context.routePath,
    route_type: context.routeType,
    router: context.routerKind,
    render_source: context.renderSource,
  });
};

function posthogDistinctId(cookie: string | undefined): string | null {
  const raw = cookie?.match(/ph_phc_[^=]*_posthog=([^;]+)/)?.[1];
  if (!raw) return null;
  try {
    const id = JSON.parse(decodeURIComponent(raw))?.distinct_id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
