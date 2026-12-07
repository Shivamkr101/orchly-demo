/**
 * Vercel AI Gateway's part of a model call (models.ts picks the provider): attribution (`user` =
 * workspace, `tags` = feature) so Gateway's spend report splits by customer and surface, routing, and
 * the cost Gateway reports per call (`gatewayCost`, written to usage_events by `recordModelUsage`).
 * Other providers ignore these options and report no cost.
 */
import type { GatewayProviderOptions } from '@ai-sdk/gateway';
import type { UsageFeature } from '@/lib/services/usage-features';

/** Who a call is for and what it is part of. */
export interface CallAttribution {
  feature: UsageFeature;
  workspaceId?: string | null;
}

/**
 * 'throughput' orders providers by output tokens per second. Measured: the default ordering
 * put every article call on a provider serving 43-49 tokens/s while others served 60-70.
 * Chat keeps the default, where time to the first word matters more.
 */
export type Routing = 'default' | 'throughput';

/**
 * The `providerOptions` for a call: Gateway's attribution and routing. Spread it when a call adds
 * options for the model's own provider.
 */
export function gatewayOptions(
  a: CallAttribution,
  opts: { routing?: Routing; caching?: boolean } = {},
): { gateway: { user?: string; tags: string[]; sort?: 'tps'; caching?: 'auto' } } {
  return {
    gateway: {
      ...(a.workspaceId ? { user: a.workspaceId } : {}),
      tags: [`feature:${a.feature}`],
      ...(opts.routing === 'throughput' ? { sort: 'tps' as const } : {}),
      ...(opts.caching ? { caching: 'auto' as const } : {}),
    } satisfies GatewayProviderOptions,
  };
}

export interface GatewayCost {
  /** Exact USD for this generation, from Gateway. Null when the response carried none. */
  costUsd: number | null;
  /** Gateway's id for the generation, the receipt that reconciles a row against its dashboard. */
  generationId: string | null;
}

/** The cost Gateway reports on one generation's provider metadata. */
export function gatewayCost(providerMetadata: unknown): GatewayCost {
  const g = (providerMetadata as { gateway?: Record<string, unknown> } | undefined)?.gateway;
  const cost = g?.cost == null ? NaN : Number(g.cost);
  return {
    costUsd: Number.isFinite(cost) ? cost : null,
    generationId: typeof g?.generationId === 'string' ? g.generationId : null,
  };
}
