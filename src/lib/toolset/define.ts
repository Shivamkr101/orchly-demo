/**
 * The shared toolset, defined once for in-app agents and MCP. A tool is a
 * set of VARIANTS, each one operation (lib/ops), and holds no logic of its own. Input is one exact
 * schema per variant (a discriminated union): one object with every field optional is how models
 * fill in the wrong fields. Callers see only the variants their grant allows, re-checked per call.
 */
import { z } from 'zod';
import type { OpDef, OpRisk } from '@/lib/ops/types';
import { allows, type Grant } from '@/lib/ops/access';

export interface Variant {
  /** Discriminator value(s) that select this variant. */
  values: string[];
  /** One line for the model: what this returns or does. */
  describe: string;
  op: OpDef;
  /** Pass the discriminator value to the operation under this field. */
  as?: string;
  /**
   * Where it is offered, when not everywhere. In the app some operations are their own tool already
   * (create_task, run_agent: plumbing every agent has), so the shared tool offers them on MCP only.
   */
  surfaces?: Array<'app' | 'mcp'>;
}

export interface SharedTool {
  name: string;
  title: string;
  /** For the model: what the tool is for. Each variant adds its own line. */
  description: string;
  /** The field that picks the variant: "view" for reads, "action" for changes, or a noun ("source", "kind"). */
  key: 'view' | 'action' | 'source' | 'kind';
  variants: Variant[];
  /** Where it is offered. Default both. */
  surfaces?: Array<'app' | 'mcp'>;
}

export function defineSharedTool(t: SharedTool): SharedTool {
  const seen = new Set<string>();
  for (const v of t.variants) for (const val of v.values) {
    if (seen.has(val)) throw new Error(`[toolset] ${t.name}: ${t.key} "${val}" is defined twice`);
    seen.add(val);
  }
  return t;
}

/**
 * Add variants to a tool defined elsewhere (paid features extend community tools from ee/).
 * Adding a variant that is already there with the same operation is a no-op; a value taken by a
 * different operation is an error.
 */
export function extendSharedTool(t: SharedTool, variants: Variant[]): boolean {
  let changed = false;
  for (const v of variants) {
    const existing = t.variants.find((x) => x.values.some((val) => v.values.includes(val)));
    if (existing) {
      if (existing.op !== v.op) throw new Error(`[toolset] ${t.name}: ${t.key} "${v.values.join('|')}" is defined twice`);
      continue;
    }
    t.variants.push(v);
    changed = true;
  }
  return changed;
}

export type Surface = 'app' | 'mcp';
const onSurface = (v: Variant, surface: Surface) => !v.surfaces || v.surfaces.includes(surface);

/** The variants a grant reaches on a surface. */
export function variantsFor(t: SharedTool, grant: Grant, surface: Surface = 'app'): Variant[] {
  return t.variants.filter((v) => onSurface(v, surface) && allows(grant, v.op.access, v.op.risk));
}

function asObject(schema: z.ZodTypeAny, name: string): z.AnyZodObject {
  if (schema instanceof z.ZodObject) return schema;
  // A transforming schema (create_schedule) still parses an object underneath.
  if (schema instanceof z.ZodEffects) return asObject(schema.innerType(), name);
  throw new Error(`[toolset] ${name}: an operation's input must be an object`);
}

/** The `request` schema for these variants: one exact shape per variant. */
export function requestSchema(t: SharedTool, variants: Variant[]): z.ZodTypeAny {
  const options = variants.map((v) => {
    let schema = asObject(v.op.input, v.op.name);
    if (v.as) schema = schema.omit({ [v.as]: true });
    const disc = v.values.length === 1 ? z.literal(v.values[0]) : z.enum(v.values as [string, ...string[]]);
    return schema.extend({ [t.key]: disc }).describe(v.describe);
  });
  if (options.length === 1) return options[0];
  return z.discriminatedUnion(t.key, options as unknown as [z.AnyZodObject, z.AnyZodObject, ...z.AnyZodObject[]]);
}

/** The tool's description: its own line, then each variant it shows with that operation's guidance. */
export function describeTool(t: SharedTool, variants: Variant[]): string {
  return [t.description, ...variants.map((v) => `- ${t.key} ${v.values.join(' | ')}: ${v.op.description}`)].join('\n');
}

/** Resolve a call to its variant and the operation's input. Throws on an unknown or ungranted value. */
export function route(t: SharedTool, grant: Grant, request: Record<string, unknown>, surface: Surface = 'app'): { variant: Variant; input: Record<string, unknown> } {
  const value = String(request?.[t.key] ?? '');
  const variant = t.variants.find((v) => v.values.includes(value) && onSurface(v, surface));
  if (!variant) throw new RouteError(`Unknown ${t.key} "${value}". Use one of: ${t.variants.flatMap((v) => v.values).join(', ')}.`);
  if (!allows(grant, variant.op.access, variant.op.risk)) throw new RouteError(`${t.name} ${t.key} "${value}" is not available to this agent or key.`);
  const { [t.key]: _drop, ...rest } = request;
  return { variant, input: variant.as ? { ...rest, [variant.as]: value } : rest };
}

export class RouteError extends Error {}

const RANK: OpRisk[] = ['read', 'internal', 'write', 'spend', 'destructive', 'outbound'];
/** The highest risk among some variants: what a tool may do at worst. */
export function worstRisk(variants: Variant[]): OpRisk {
  return variants.reduce<OpRisk>((w, v) => (RANK.indexOf(v.op.risk) > RANK.indexOf(w) ? v.op.risk : w), 'read');
}
