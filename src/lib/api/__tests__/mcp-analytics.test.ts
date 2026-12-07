/**
 * MCP analytics: a tool call on an instrumented server reaches PostHog as `$mcp_tool_call`, with the
 * caller and the workspace's name on it, and a failed call is flagged as one.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PostHog } from 'posthog-node';

vi.mock('@/lib/ai/analytics-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/analytics-context')>()),
  workspaceLabel: async () => ({ workspaceName: 'Acme', organizationId: 'org-1', organizationName: 'Acme Inc' }),
}));

const events: any[] = [];

beforeAll(() => {
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  // The module's shared client, with capture recorded instead of sent.
  const client = new PostHog('phc_test');
  for (const m of ['capture', 'captureImmediate'] as const) {
    vi.spyOn(client, m).mockImplementation(((e: any) => { events.push({ event: e.event, distinct_id: e.distinctId, properties: e.properties }); }) as any);
  }
  (globalThis as any).__mcpPosthog = client;
});

async function connect() {
  const { instrumentMcp, flushMcpAnalytics } = await import('../mcp/analytics');
  const server = new McpServer({ name: 'orchly', version: '2.0.0' });
  instrumentMcp(server);
  server.registerTool('get_page', { description: 'A page', inputSchema: { workspace_id: z.string().optional(), request: z.object({ url: z.string() }) } }, async (args: any) =>
    args.request.url === 'bad'
      ? { content: [{ type: 'text' as const, text: '{"code":"unprocessable"}' }], isError: true }
      : { content: [{ type: 'text' as const, text: '{"ok":true}' }] });
  const [a, b] = InMemoryTransport.createLinkedPair();
  // What withMcpAuth attaches to every request (server.ts verifyToken).
  const principal = { type: 'user', userId: 'user-1', scopes: ['*'], apiKeyId: null };
  const send = b.send.bind(b);
  b.send = (msg: any, opts?: any) => send(msg, { ...opts, authInfo: { token: 't', clientId: 'c', scopes: ['*'], extra: { principal, workspaceHeader: null } } });
  await server.connect(a);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(b);
  return { client, flush: flushMcpAnalytics };
}

describe('MCP analytics', () => {
  it('captures tool calls with the caller and workspace, and flags failures', async () => {
    const { client, flush } = await connect();
    await client.callTool({ name: 'get_page', arguments: { workspace_id: 'ws-1', request: { url: 'https://a.com' } } });
    await client.callTool({ name: 'get_page', arguments: { workspace_id: 'ws-1', request: { url: 'bad' } } });
    await flush();
    await new Promise((r) => setTimeout(r, 50));

    const calls = events.filter((e) => e.event === '$mcp_tool_call');
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.distinct_id).toBe('user-1');
      expect(c.properties).toMatchObject({ $mcp_tool_name: 'get_page', workspace_id: 'ws-1', workspace_name: 'Acme', organization_name: 'Acme Inc', auth_type: 'user' });
    }
    expect(calls.map((c) => c.properties.$mcp_is_error).sort()).toEqual([false, true]);
  });
});
