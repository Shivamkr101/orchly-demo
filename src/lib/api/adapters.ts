// Endpoints made from things the app already has, so the public API copies no rule. opEndpoint wraps
// an operation (lib/ops), the same function the app and agent call for a write, with its limits and
// side effects; toolEndpoint wraps an agent read tool, so the API reads what the dashboards read.
import { z } from 'zod';
import { runOp } from '@/lib/ops/define';
import { metersOf, type OpDef, type OpRisk } from '@/lib/ops/types';
import type { AgentTool, ToolContext } from '@/lib/agent-platform/types';
import { logProviderCall } from '@/lib/services/ai-usage-logger';
import { reply, type ApiContext, type Endpoint, type EndpointKind } from './define';
import type { RecordPage } from '@/lib/ops/records/contract';
import type { Principal } from './auth';
import { ALL_ROWS } from '@/lib/insight/shape';
import { log } from '@/lib/log';
import { webDataMeter } from '@/lib/web-data/vendor';

type Meta = Omit<Endpoint, 'input' | 'handler' | 'kind'> & { kind?: EndpointKind; input?: z.AnyZodObject };

export function kindOfRisk(risk: OpRisk | undefined): EndpointKind {
  switch (risk) {
    case 'read': return 'read';
    case 'destructive': return 'destructive';
    case 'spend':
    case 'outbound': return 'spend';
    default: return 'write';
  }
}

/** An operation's input as an object schema, to omit or extend fields for a path. */
export function opInput(op: OpDef): z.AnyZodObject {
  return asObject(op.input, op.name);
}

function asObject(schema: AgentTool['inputSchema'], name: string): z.AnyZodObject {
  if (schema instanceof z.ZodObject) return schema;
  throw new Error(`[api] ${name}: input must be a z.object to be served over REST`);
}

/**
 * An operation as an endpoint. `map` turns the REST input (path params merged in) into the op's
 * input, e.g. `/prompts/{id}` into `{ ids: [id] }`; `shape` post-processes the op's result.
 */
export function opEndpoint<I, O>(
  op: OpDef<I, O>,
  meta: Meta & { map?: (input: Record<string, unknown>, ctx: ApiContext) => unknown; shape?: (out: O) => unknown },
): Endpoint {
  const { map, shape, ...rest } = meta;
  return {
    kind: kindOfRisk(op.risk),
    description: op.description,
    ...(op.cost ? { cost: op.cost } : {}),
    ...(op.credits ? { credits: op.credits } : {}),
    ...rest,
    input: meta.input ?? asObject(op.input, op.name),
    handler: async (input, ctx) => {
      const opInput = map ? map(input, ctx) : input;
      const out = await runOp(op, opInput, {
        db: ctx.db,
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        surface: 'api',
        principal: resultPrincipal(ctx.principal),
      });
      if (op.meter) meterOp(op, opInput, out, ctx);
      return shape ? shape(out) : out;
    },
  };
}

/*
 * An operation that calls a paid vendor declares it (`meter`); the agent adapter records it, and so
 * must this one, or a Brand Brain URL added through the API would be a scrape nobody paid for.
 */
function meterOp(op: OpDef, input: unknown, output: unknown, ctx: ApiContext) {
  if (!ctx.organizationId) return;
  for (const m of metersOf(op.meter)) {
    const units = m.units ? m.units(input, output) : 1;
    if (!units || units < 1) continue;
    const billed = m.vendor === 'web-data' ? webDataMeter(m.unitKind) : { vendor: m.vendor, unitKind: m.unitKind };
    if (!billed) continue;
    void logProviderCall(ctx.db, {
      organization_id: ctx.organizationId,
      workspace_id: ctx.workspaceId,
      user_id: ctx.userId,
      feature: m.feature,
      vendor: billed.vendor,
      unitKind: billed.unitKind,
      units,
      request_metadata: { op: op.name, origin: ctx.surface === 'mcp' ? 'mcp' : 'api', request_id: ctx.requestId },
    }).catch((e) => log.warn('metering failed', { detail: (e as Error)?.message }));
  }
}

/**
 * A metrics operation (lib/ops/metrics.ts) served on its REST path, one view per call:
 * `/search-console/{metric}` runs view {metric}. A program gets every row it asked for, not the
 * preview a model is shown (insight/shape.ts keeps them under ALL_ROWS).
 */
export function metricsEndpoint(op: OpDef, meta: Meta): Endpoint {
  const base = opInput(op);
  const views = (base.shape.views as z.ZodArray<z.ZodEnum<[string, ...string[]]>>).element.options;
  return opEndpoint(op, {
    ...meta,
    input: meta.input ?? base.omit({ views: true }).extend({ metric: z.enum(views as [string, ...string[]]) }),
    map: ({ metric, ...rest }: Record<string, unknown>) => ({ ...rest, views: [metric] }),
    shape: (out: unknown) => {
      const all = out && typeof out === 'object' ? (out as Record<symbol, unknown>)[ALL_ROWS] : undefined;
      return Array.isArray(all) ? { ...(out as object), rows: all, truncated: undefined } : out;
    },
  });
}

/**
 * A record page (ops/records) in the REST list shape these paths have always had: the rows under
 * `key`, paging in `meta`. Cursors are opaque, so moving from offsets to keys broke no client.
 */
export const listShape = (key: string) => (out: RecordPage) => {
  const { kind: _kind, rows, next_cursor, ...extra } = out;
  return reply({ data: { ...extra, [key]: rows }, meta: { has_more: !!next_cursor, next_cursor } });
};

/** The context an agent tool runs with when a person or program calls it directly. */
/** Who saved results belong to for an API caller: the key, or the signed-in person (lib/results). */
const resultPrincipal = (p: Principal) => (p.type === 'api_key' ? `key:${p.apiKeyId}` : `user:${p.userId}`);

export function toolContext(ctx: { workspaceId: string; userId: string | null; principal?: Principal }, origin: 'api' | 'mcp'): ToolContext {
  return { workspaceId: ctx.workspaceId, userId: ctx.userId, origin, ...(ctx.principal ? { principal: resultPrincipal(ctx.principal) } : {}) };
}
