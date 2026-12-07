import { InngestMiddleware } from 'inngest';
import { hasHeartbeat, pingHeartbeat } from '@/lib/observability/heartbeat';

/**
 * Better Stack heartbeats for Inngest functions (lib/observability/heartbeat.ts). When a function
 * listed in BETTERSTACK_HEARTBEATS finishes a run without error, its heartbeat is pinged. `finished`
 * fires once per run, on the final response, not after each step.
 */
export const heartbeatMiddleware = new InngestMiddleware({
  name: 'Better Stack heartbeats',
  init: () => ({
    onFunctionRun: ({ fn }) => {
      const id = fn.id();
      if (!hasHeartbeat(id)) return {};
      return {
        finished: async ({ result }) => {
          if (result.error === undefined) await pingHeartbeat(id);
        },
      };
    },
  }),
});
