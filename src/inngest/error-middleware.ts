import { InngestMiddleware } from 'inngest';
import { captureServerError } from '@/lib/observability/capture-error';

/**
 * Inngest function failures to PostHog Error Tracking (lib/observability/capture-error.ts).
 *
 * Only a failure that ends the run is sent: the last attempt, a NonRetriableError, or a step that
 * exhausted its own retries and was not caught (StepError). Earlier attempts retry and would turn
 * one incident into four issues. A failing step reports when its error ends the function.
 */
export const errorTrackingMiddleware = new InngestMiddleware({
  name: 'PostHog error tracking',
  init: () => ({
    onFunctionRun: ({ fn, ctx }) => {
      let attempt: number | undefined;
      let maxAttempts: number | undefined;
      return {
        transformInput: ({ ctx: full }) => {
          attempt = full.attempt;
          maxAttempts = full.maxAttempts;
        },
        finished: async ({ result }) => {
          const error = result.error;
          if (error === undefined) return;
          const name = (error as { name?: unknown } | null)?.name;
          const final =
            name === 'NonRetriableError' ||
            name === 'StepError' ||
            (typeof attempt === 'number' && typeof maxAttempts === 'number' && attempt + 1 >= maxAttempts);
          if (!final) return;
          const data = (ctx.event?.data ?? {}) as Record<string, unknown>;
          const workspaceId = data.workspaceId ?? data.workspace_id;
          await captureServerError(error, {
            source: 'inngest',
            function_id: fn.id(),
            event_name: ctx.event?.name,
            run_id: ctx.runId,
            attempt,
            max_attempts: maxAttempts,
            workspaceId: typeof workspaceId === 'string' ? workspaceId : null,
          });
        },
      };
    },
  }),
});
