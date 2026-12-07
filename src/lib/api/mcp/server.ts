// The MCP server: the tools in MCP_TOOLS (catalog.ts). Each call is routed to its variant, which runs
// an agent tool or a REST endpoint in-process through the same pipeline as REST (auth, scope,
// workspace, plan, rate limit, credits, usage as surface 'mcp', audit). Served at /api/mcp and
// api.orchly.ai/mcp.
import { createHash } from 'crypto';
import { z } from 'zod';
import { after } from 'next/server';
import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { toolRegistry } from '@/lib/agent-platform/tools/registry';
import { executeAgentTool } from '@/lib/agent-platform/tools/define';
import { authenticate, type Principal } from '../auth';
import { ApiError, toApiError } from '../errors';
import { OpError, type OpErrorCode } from '@/lib/ops/types';
import { agentToolOf } from '@/lib/toolset/agent';
import { runPipeline, newRequestId, type Callable } from '../pipeline';
import { endpoints } from '../registry';
import { defaultCost, isReply, type ApiContext, type Endpoint, type EndpointKind } from '../define';
import { toolContext, kindOfRisk } from '../adapters';
import { MCP_TOOLS, type CompositeTool, type Variant } from './catalog';
import { sharedTools } from '@/lib/toolset/tools';
import { describeTool, requestSchema, route, RouteError, variantsFor, worstRisk, type SharedTool } from '@/lib/toolset/define';
import { FULL_GRANT, grantFromScopes } from '@/lib/ops/access';
import { instrumentMcp, flushMcpAnalytics } from './analytics';

const INSTRUCTIONS = [
  'Orchly: AI search visibility, organic search, site health, content and agents for one brand (a workspace).',
  'Each tool takes `request`, whose `view`, `kind`, `source` or `action` picks what to do; each has its own fields.',
  'Start with get_context (views workspace and brand): what the workspace is and the business as Orchly\'s agents know it.',
  'Every tool takes an optional workspace_id. Omit it when the connection reaches one workspace; otherwise call get_account for the ids and pass one.',
  'Tools that change the workspace or spend credits say so. Confirm with the person before running them.',
].join('\n');

const WORKSPACE_ARG = z.string().uuid().optional().describe('Target workspace id. Omit when the connection reaches exactly one workspace (see get_account).');

/** Results go into the model's context; beyond this they are refused with a hint to narrow. */
const MAX_RESULT_CHARS = 60_000;

type Extra = { authInfo?: AuthInfo };
/** What every tool receives: the optional workspace and the `request` its schema validated. */
type ToolArgs = { workspace_id?: unknown; request?: Record<string, unknown> };
type McpText = { content: { type: 'text'; text: string }[]; isError?: boolean };

function text(body: unknown, isError = false): McpText {
  const s = typeof body === 'string' ? body : JSON.stringify(body);
  if (!isError && s.length > MAX_RESULT_CHARS) {
    return text({
      code: 'result_too_large',
      message: `This result is about ${Math.round(s.length / 1024)} KB, too large to return. Narrow it (a shorter date range, a filter, or a smaller limit) and call again.`,
    }, true);
  }
  return { content: [{ type: 'text', text: s }], ...(isError ? { isError: true } : {}) };
}

interface Resolved {
  variant: Variant;
  schema: z.AnyZodObject;
  callable: Callable;
  run: (input: Record<string, unknown>, ctx: ApiContext) => Promise<{ status: number; body: unknown }>;
}

const endpointById = (id: string): Endpoint | undefined => endpoints().find((e) => e.id === id);

function resolve(tool: CompositeTool, v: Variant): Resolved {
  const route = `${tool.name}.${v.values.length === 1 ? v.values[0] : '*'}`;

  if ('endpoint' in v.target) {
    const e = endpointById(v.target.endpoint);
    if (!e) throw new Error(`[mcp] ${tool.name}: unknown endpoint ${v.target.endpoint}`);
    return {
      variant: v,
      schema: v.schema ?? e.input,
      callable: {
        route, kind: v.kind ?? e.kind, scope: v.scope ?? e.scope, feature: v.feature ?? e.feature,
        workspace: e.workspace !== false, cost: v.cost ?? defaultCost(e), credits: v.credits ?? e.credits,
      },
      run: async (input, ctx) => {
        const out = await e.handler(input, ctx);
        const data = isReply(out) ? { ...(out.data as object), ...(out.meta ? { meta: out.meta } : {}) } : out;
        return { status: 200, body: { data } };
      },
    };
  }

  const t = toolRegistry.get(v.target.tool);
  if (!t) throw new Error(`[mcp] ${tool.name}: unknown agent tool ${v.target.tool}`);
  const own = t.inputSchema instanceof z.ZodObject ? t.inputSchema : null;
  const base = v.schema ?? own;
  if (!base) throw new Error(`[mcp] ${t.key}: input is not an object; give the variant a schema`);
  let schema: z.AnyZodObject = base;
  if (v.as) schema = schema.omit({ [v.as]: true });
  const kind: EndpointKind = v.kind ?? (t.risk ? kindOfRisk(t.risk) : t.kind === 'read' ? 'read' : 'write');
  if (!v.scope) throw new Error(`[mcp] ${tool.name}.${v.values[0]}: a tool variant needs a scope`);
  return {
    variant: v,
    schema,
    callable: { route, kind, scope: v.scope, feature: v.feature, workspace: true, cost: v.cost ?? (kind === 'read' ? 1 : 2), credits: v.credits },
    run: async (input, ctx) => {
      const res = await executeAgentTool(t, toolContext(ctx, 'mcp'), input);
      return res?.ok
        ? { status: 200, body: { data: res.data } }
        : { status: 422, body: { error: { code: 'unprocessable', message: String(res?.error ?? 'The tool could not complete.') } } };
    },
  };
}

function inputSchema(tool: CompositeTool, resolved: Resolved[]) {
  const options = resolved.map((r) => {
    const values = r.variant.values;
    const disc = values.length === 1 ? z.literal(values[0]) : z.enum(values as [string, ...string[]]);
    return r.schema.omit({ [tool.key]: true }).extend({ [tool.key]: disc }).describe(r.variant.describe);
  });
  const request = options.length === 1
    ? options[0]
    // zod cannot see that omit().extend() keeps the discriminator, so the tuple is asserted.
    : z.discriminatedUnion(tool.key, options as unknown as [z.AnyZodObject, z.AnyZodObject, ...z.AnyZodObject[]]);
  const needsWorkspace = resolved.some((r) => r.callable.workspace);
  return z.object({
    ...(needsWorkspace ? { workspace_id: WORKSPACE_ARG } : {}),
    request,
  });
}

function annotations(resolved: Resolved[]) {
  const kinds = new Set(resolved.map((r) => r.callable.kind));
  return {
    readOnlyHint: kinds.size === 1 && kinds.has('read'),
    destructiveHint: kinds.has('destructive'),
    idempotentHint: kinds.size === 1 && kinds.has('read'),
    openWorldHint: resolved.some((r) => !!r.callable.credits),
  };
}

export function buildCatalog() {
  return MCP_TOOLS.map((tool) => {
    const resolved = tool.variants.map((v) => resolve(tool, v));
    const byValue = new Map<string, Resolved>();
    for (const r of resolved) for (const val of r.variant.values) {
      if (byValue.has(val)) throw new Error(`[mcp] ${tool.name}: ${tool.key} "${val}" is defined twice`);
      byValue.set(val, r);
    }
    return { tool, resolved, byValue, schema: inputSchema(tool, resolved), annotations: annotations(resolved) };
  });
}

/*
 * MCP clients retry a call that timed out, and unlike REST callers they cannot send an
 * Idempotency-Key. Without one a retried run_agent start or research call ran, and charged, twice.
 * Spending calls get a key from their exact arguments, so an identical call inside the same
 * 10-minute window replays the first answer; asking again later runs again.
 */
const SPEND_WINDOW_MS = 10 * 60_000;
function spendKey(callable: Callable, args: Record<string, unknown>): string | undefined {
  if (callable.kind !== 'spend' && !callable.credits) return undefined;
  const window = Math.floor(Date.now() / SPEND_WINDOW_MS);
  return `mcp:${createHash('sha256').update(`${callable.route}:${JSON.stringify(args)}:${window}`).digest('hex').slice(0, 48)}`;
}

function authFrom(extra: Extra): { principal: Principal; workspaceHeader: string | null } | null {
  const e = extra.authInfo?.extra as { principal?: Principal; workspaceHeader?: string | null } | undefined;
  return e?.principal ? { principal: e.principal, workspaceHeader: e.workspaceHeader ?? null } : null;
}

/** What a credential may use: an API key by its scopes, a signed-in person everything. */
const grantOf = (p: Principal) => (p.type === 'api_key' ? grantFromScopes(p.scopes) : FULL_GRANT);

/*
 * A shared tool (lib/toolset): the definition the in-app agent uses too. Each call runs its
 * variant's operation through the same pipeline as everything else on this server.
 */
async function callShared(t: SharedTool, args: ToolArgs, extra: Extra): Promise<McpText> {
  const auth = authFrom(extra);
  if (!auth) return text({ code: 'unauthorized', message: 'Missing or invalid credential.' }, true);
  let routed: ReturnType<typeof route>;
  try {
    routed = route(t, grantOf(auth.principal), { ...(args.request ?? {}) }, 'mcp');
  } catch (e) {
    if (e instanceof RouteError) return text({ code: 'validation_error', message: e.message }, true);
    throw e;
  }
  const { variant, input } = routed;
  const kind = kindOfRisk(variant.op.risk);
  const callable: Callable = {
    route: `${t.name}.${variant.values[0]}`, kind, workspace: true, cost: variant.op.cost ?? (kind === 'read' ? 1 : 2), credits: variant.op.credits,
  };
  const result = await runPipeline(callable, pipelineRequest(auth, args, input, callable), async (_input, ctx) => {
    // Through executeAgentTool, as an in-app agent's call: oversized answers are saved for
    // get_results rather than cut, and replies are capped for the client's context.
    const tool = agentToolOf(t, grantOf(ctx.principal), 'mcp')!;
    const res = await executeAgentTool(tool, toolContext(ctx, 'mcp'), { request: args.request ?? {} });
    if (!res?.ok) {
      const known = toApiError(new OpError((res?.code as OpErrorCode) ?? 'validation_error', String(res?.error ?? 'The tool could not complete.')));
      throw known ?? new ApiError('unprocessable', String(res?.error ?? 'The tool could not complete.'));
    }
    return { status: 200, body: { data: res.data } };
  });
  return reply(result);
}

type Auth = NonNullable<ReturnType<typeof authFrom>>;

function pipelineRequest(auth: Auth, args: ToolArgs, input: Record<string, unknown>, callable: Callable) {
  return {
    surface: 'mcp' as const,
    method: 'TOOL',
    credential: null,
    principal: auth.principal,
    workspaceId: (typeof args.workspace_id === 'string' && args.workspace_id) || auth.workspaceHeader,
    input,
    requestId: newRequestId(),
    idempotencyKey: spendKey(callable, args),
  };
}

function reply(result: { status: number; body: unknown }): McpText {
  const body = result.body as { data?: unknown; error?: unknown } | null;
  if (result.status >= 400) return text(body?.error ?? body, true);
  return text(body?.data ?? body);
}

function registerShared(server: Parameters<Parameters<typeof createMcpHandler>[0]>[0], t: SharedTool) {
  const mcpVariants = variantsFor(t, FULL_GRANT, 'mcp');
  const risk = worstRisk(mcpVariants);
  server.registerTool(
    t.name,
    {
      title: t.title,
      description: describeTool(t, mcpVariants),
      inputSchema: { workspace_id: WORKSPACE_ARG, request: requestSchema(t, mcpVariants) },
      annotations: { readOnlyHint: risk === 'read', destructiveHint: risk === 'destructive', idempotentHint: risk === 'read', openWorldHint: risk === 'outbound' || t.variants.some((v) => v.op.thirdPartyContent) },
    },
    (args: ToolArgs, extra: Extra) => callShared(t, args, extra),
  );
}

const base = createMcpHandler(
  (server) => {
    // Before any tool is registered, so every one is wrapped (analytics.ts).
    instrumentMcp(server);
    for (const t of sharedTools.list()) if (!t.surfaces || t.surfaces.includes('mcp')) registerShared(server, t);
    for (const entry of buildCatalog()) {
      const { tool, byValue } = entry;
      server.registerTool(
        tool.name,
        { title: tool.title, description: tool.description, inputSchema: entry.schema, annotations: entry.annotations },
        async (args: ToolArgs, extra: Extra) => {
          const auth = authFrom(extra);
          if (!auth) return text({ code: 'unauthorized', message: 'Missing or invalid credential.' }, true);
          const request: Record<string, unknown> = { ...(args.request ?? {}) };
          const value = String(request[tool.key] ?? '');
          const r = byValue.get(value);
          if (!r) return text({ code: 'validation_error', message: `Unknown ${tool.key} "${value}".` }, true);
          delete request[tool.key];
          if (r.variant.as) request[r.variant.as] = value;
          const result = await runPipeline(r.callable, pipelineRequest(auth, args, request, r.callable), (input, ctx) => r.run(input, ctx));
          return reply(result);
        },
      );
    }
  },
  { serverInfo: { name: 'orchly', version: '2.0.0' }, instructions: INSTRUCTIONS },
  { basePath: '/api', maxDuration: 300, verboseLogs: false, disableSse: true },
);

/* Authenticate once per request; tools read the principal from the AuthInfo. */
async function verifyToken(req: Request, bearer?: string): Promise<AuthInfo | undefined> {
  if (!bearer) return undefined;
  try {
    const principal = await authenticate(bearer);
    return {
      token: bearer,
      clientId: principal.type === 'api_key' ? principal.organizationId : principal.userId,
      scopes: principal.scopes,
      extra: { principal, workspaceHeader: req.headers.get('x-workspace-id') },
    };
  } catch {
    // Any failure is "no valid credential" here; handleMcp has already answered 503 for our outages.
    return undefined;
  }
}

const authed = withMcpAuth(base, verifyToken, { required: true });

/**
 * mcp-handler matches only /api/mcp; on api.orchly.ai the public path is /mcp. Present the path the
 * handler expects on both hosts.
 */
export async function handleMcp(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname !== '/api/mcp') {
    url.pathname = '/api/mcp';
    const init: RequestInit & { duplex?: 'half' } = { method: req.method, headers: req.headers };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      init.body = req.body;
      init.duplex = 'half';
    }
    req = new Request(url.toString(), init);
  }
  /*
   * withMcpAuth turns ANY verification failure into a 401, which tells the client to sign in again.
   * When it is our side that is down (auth or database), answer 503 instead so the connector simply
   * retries. A successful check here is cached, so verifyToken below costs nothing extra.
   */
  const [scheme, bearer] = (req.headers.get('authorization') ?? '').split(' ');
  if (scheme?.toLowerCase() === 'bearer' && bearer) {
    try {
      await authenticate(bearer);
    } catch (e) {
      if (e instanceof ApiError && e.status >= 500) {
        return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers: e.headers });
      }
    }
  }
  // After the response has finished streaming, so the call's events are complete when sent.
  after(flushMcpAnalytics);
  return authed(req);
}
