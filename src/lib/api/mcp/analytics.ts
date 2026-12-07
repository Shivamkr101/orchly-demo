// MCP analytics: every initialize, tool listing and tool call, to PostHog (`$mcp_*` events) through
// @posthog/mcp; failed calls also go to Error tracking. Events carry the same workspace,
// organization and caller keys as the AI events, so MCP usage breaks down by customer next to AI
// cost. Off without a PostHog project token.
import { publicEnv } from '@/lib/public-env';
import { PostHog } from 'posthog-node';
import { instrument } from '@posthog/mcp';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { aiEventProperties, workspaceLabel } from '@/lib/ai/analytics-context';
import type { Principal } from '../auth';

const token = publicEnv().posthogKey;

// One client per process, shared through globalThis for the same reason as lib/ai/tracing.ts.
const shared = globalThis as typeof globalThis & { __mcpPosthog?: PostHog };
const posthog: PostHog | undefined = token
  ? (shared.__mcpPosthog ??= new PostHog(token, { host: publicEnv().posthogHost }))
  : undefined;

type Extra = { authInfo?: AuthInfo; requestInfo?: { headers?: Record<string, string | string[] | undefined> } } | undefined;

function principalOf(extra: unknown): { principal: Principal; workspaceHeader: string | null } | null {
  const e = (extra as Extra)?.authInfo?.extra as { principal?: Principal; workspaceHeader?: string | null } | undefined;
  return e?.principal ? { principal: e.principal, workspaceHeader: e.workspaceHeader ?? null } : null;
}

/** The workspace a call targets: its argument, else the header, else the key's only workspace. */
function workspaceOf(args: Record<string, unknown> | undefined, auth: ReturnType<typeof principalOf>): string | null {
  const arg = typeof args?.workspace_id === 'string' ? args.workspace_id : null;
  if (arg) return arg;
  if (auth?.workspaceHeader) return auth.workspaceHeader;
  const keyed = auth?.principal.type === 'api_key' ? auth.principal.keyWorkspaceIds : null;
  return keyed?.length === 1 ? keyed[0] : null;
}

/**
 * Who is calling. A person signed in through OAuth (the Claude and ChatGPT connectors) is the same
 * person the browser identifies, so their MCP use sits on their profile. An API key is its own
 * caller, named so the Users list reads "API key 1a2b3c4d".
 */
function callerOf(principal: Principal): { distinctId: string; properties?: Record<string, unknown> } {
  if (principal.type === 'user') return { distinctId: principal.userId };
  return {
    distinctId: `api_key:${principal.apiKeyId}`,
    properties: { name: `API key ${principal.apiKeyId.slice(0, 8)}`, is_api_key: true, organization_id: principal.organizationId },
  };
}

/** Instrument a freshly built MCP server. Call before any tool is registered. */
export function instrumentMcp(server: unknown): void {
  if (!posthog) return;
  instrument(server, posthog, {
    serverBuild: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
    /*
     * Measure, never change what the agent sees. By default the SDK adds three arguments to every
     * tool (a required `context` intent sentence, a required `llm_model`, and `conversation_id`),
     * each with a long description, and appends a block to every result: about 5k tokens across 19
     * tools in every connected client, plus an instruction not to call tools in parallel. The
     * server is stateless, so without conversation_id each call is its own session; the caller and
     * workspace still tie calls together.
     */
    context: false,
    captureModel: false,
    enableConversationId: false,
    identify: async (_request, extra) => {
      const auth = principalOf(extra);
      return auth ? callerOf(auth.principal) : null;
    },
    eventProperties: async (request, extra) => {
      const auth = principalOf(extra);
      const workspaceId = workspaceOf(request.params?.arguments, auth);
      const userId = auth?.principal.type === 'user' ? auth.principal.userId : null;
      return {
        ...(workspaceId ? aiEventProperties({ workspaceId, label: await workspaceLabel(workspaceId), userId }) : {}),
        // An API key has no person behind it, but someone ran it on purpose: not background work.
        triggered_by: 'person',
        auth_type: auth?.principal.type ?? 'none',
        environment: process.env.VERCEL_ENV ?? 'development',
      };
    },
  });
}

/** Send what this request captured. Run after the response, since a tool call can stream. */
export async function flushMcpAnalytics(): Promise<void> {
  await posthog?.flush().catch(() => {});
}
