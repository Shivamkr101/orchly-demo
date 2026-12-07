/**
 * A shared tool (define.ts) as an in-app agent tool.
 *
 * The same name, `{ request }` input and output an MCP client sees. Narrowed to a grant: a variant
 * the agent may not use is left out of the schema it reads, and refused if called anyway.
 */
import { z } from 'zod';
import { runOp, previewOp } from '@/lib/ops/define';
import { metersOf } from '@/lib/ops/types';
import { FULL_GRANT, type Grant } from '@/lib/ops/access';
import type { RegistryTool } from '@/lib/agent-platform/types';
import { opCtx, opFailure } from '@/lib/agent-platform/tools/from-op';
import { describeTool, requestSchema, route, RouteError, variantsFor, worstRisk, type SharedTool, type Surface } from './define';

export function agentToolOf(t: SharedTool, grant: Grant = FULL_GRANT, surface: Surface = 'app'): RegistryTool | null {
  const variants = variantsFor(t, grant, surface);
  if (!variants.length) return null;
  const risk = worstRisk(variants);
  return {
    key: t.name,
    kind: risk === 'read' ? 'read' : 'act',
    risk,
    title: t.title,
    gated: risk === 'read' || risk === 'internal' || risk === 'write' ? false : undefined,
    // Each variant's vendor meters count only when that variant ran, reading its operation's output.
    meter: variants.flatMap((v) => metersOf(v.op.meter).map((m) => ({
      ...m,
      units: (input: unknown, result: unknown) => {
        const { [t.key]: value, ...opInput } = ((input as { request?: Record<string, unknown> })?.request ?? {});
        if (!v.values.includes(String(value))) return 0;
        return m.units ? m.units(opInput, (result as { data?: unknown } | null)?.data) : 1;
      },
    }))),
    // Each call is approved for what it does: adding prompts spends, deleting them is destructive.
    riskFor: (input) => {
      const value = String((input as { request?: Record<string, unknown> })?.request?.[t.key] ?? '');
      return t.variants.find((v) => v.values.includes(value))?.op.risk ?? risk;
    },
    description: describeTool(t, variants),
    inputSchema: z.object({ request: requestSchema(t, variants) }),
    preview: async (input, ctx) => {
      const { variant, input: opInput } = route(t, ctx.grant ?? grant, (input as { request: Record<string, unknown> }).request, surface);
      return previewOp(variant.op, opInput, opCtx(ctx));
    },
    execute: async (input, ctx) => {
      try {
        const { variant, input: opInput } = route(t, ctx.grant ?? grant, (input as { request: Record<string, unknown> }).request ?? {}, surface);
        const data = await runOp(variant.op, opInput, opCtx(ctx));
        return { ok: true, data, ...(variant.op.thirdPartyContent ? { thirdPartyContent: true } : {}), ...(variant.op.longText ? { longText: true } : {}) };
      } catch (e) {
        if (e instanceof RouteError) return { ok: false, error: e.message, code: 'validation_error' };
        const failure = opFailure(e);
        if (failure) return failure;
        throw e;
      }
    },
  };
}
