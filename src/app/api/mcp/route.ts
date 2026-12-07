// Remote MCP server (Streamable HTTP) at /api/mcp, and api.orchly.ai/mcp. The server is built in
// src/lib/api/mcp/server.ts: the agent's own tools plus a few API endpoints, run in-process through
// the same pipeline as the REST API. Accepts an Orchly API key or a Supabase OAuth token (the one-click
// Claude and ChatGPT connectors; discovery at /.well-known/oauth-protected-resource).
import '@edition/server';
import { handleMcp } from '@/lib/api/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export { handleMcp as GET, handleMcp as POST, handleMcp as DELETE };
