// Who is calling, and which workspace they may act on. Shared by REST and MCP. Accepts an API key
// (`Bearer obk_live_...`, organization-scoped with explicit scopes) or an OAuth token (a person via
// Supabase's OAuth server, limited to their workspaces). The service-role client is used throughout,
// so tenancy is enforced here and in every query (`.eq('workspace_id', ...)`), never by RLS.

import { publicEnv } from '@/lib/public-env';
import { createHash } from 'crypto';
import { createAdminClient } from '@/lib/supabase/api-auth';
import { hashApiKey } from './keys';
import { ApiError, unavailable } from './errors';
import { TtlCache } from '@/lib/cache/ttl-cache';
import { log } from '@/lib/log';
import type { Tables } from '@/types/database';

export type Principal =
  | {
      type: 'api_key';
      apiKeyId: string;
      organizationId: string;
      /** Workspace allow-list; null = every workspace in the organization. */
      keyWorkspaceIds: string[] | null;
      scopes: string[];
      userId: null;
    }
  | {
      type: 'user';
      userId: string;
      /** OAuth grants are all-or-nothing in Supabase, so a person has every scope. */
      scopes: ['*'];
      apiKeyId: null;
    };

type KeyRow = { id: string; organization_id: string; workspace_ids: string[] | null; scopes: string[] | null; expires_at: string | null; revoked_at: string | null };

// Every Supabase call from Vercel costs ~300ms (region split) and these answers change on the scale
// of minutes, so they are remembered in-process: a revoked key stops working within KEY_TTL, a token
// is never trusted past its own expiry, and NEGATIVE_TTL keeps a flood of bad keys off the database.
const keyCache = new TtlCache<KeyRow | null>(5_000);
const tokenCache = new TtlCache<string | null>(5_000);
const workspaceCache = new TtlCache<{ organizationId: string } | null>(10_000);

const KEY_TTL = 30_000;
const TOKEN_TTL = 60_000;
const NEGATIVE_TTL = 10_000;
const WORKSPACE_TTL = 60_000;

/** The raw bearer token (any shape) or X-API-Key. */
export function extractCredential(headers: Headers): string | null {
  const auth = headers.get('authorization');
  if (auth) {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) return m[1].trim();
  }
  return headers.get('x-api-key')?.trim() || null;
}

/* API keys                                                                                          */

async function lookupKeyRow(secret: string): Promise<KeyRow | null> {
  const hash = hashApiKey(secret);
  const hit = keyCache.get(hash);
  if (hit !== undefined) return hit;

  const db = createAdminClient();
  const { data, error } = await db
    .from('api_keys')
    .select('id, organization_id, workspace_ids, scopes, expires_at, revoked_at')
    .eq('key_hash', hash)
    .maybeSingle();
  if (error) throw unavailable('API key verification');
  const row = (data as KeyRow | null) ?? null;
  keyCache.set(hash, row, row ? KEY_TTL : NEGATIVE_TTL);
  if (row) touchKey(row.id);
  return row;
}

/*
 * last_used_at, at most once per key per 5 minutes per instance. The update is then'd on purpose:
 * a PostgREST builder only runs when it is awaited or then'd, so a bare `void` would never write.
 */
const touched = new TtlCache<true>(10_000);
function touchKey(id: string) {
  if (touched.get(id)) return;
  touched.set(id, true, 5 * 60_000);
  createAdminClient().from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', id)
    .then(({ error }: { error: { message: string } | null }) => { if (error) log.warn('last_used_at update failed', { detail: error.message }); });
}

/* OAuth / Supabase tokens                                                                           */

/** Seconds-since-epoch expiry from a JWT, without verifying it (only used to bound the cache). */
function jwtExp(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

/**
 * A Supabase-issued access token as a user id, or null. OAuth 2.1 server tokens (the Claude / ChatGPT
 * connectors) are validated by the OIDC userinfo endpoint, which /auth/v1/user rejects; ordinary
 * session tokens by getUser.
 */
async function lookupUserId(token: string): Promise<string | null> {
  const cacheKey = createHash('sha256').update(token).digest('hex');
  const hit = tokenCache.get(cacheKey);
  if (hit !== undefined) return hit;

  let userId: string | null = null;
  /*
   * Rejected and unreachable are different answers. A token the auth service refuses is a 401; an
   * auth service that times out or errors says nothing about the token, and answering 401 made MCP
   * connectors ask people to sign in again during a blip, then cached that for 10 seconds.
   */
  let unreachable = false;
  const base = publicEnv().supabaseUrl;
  const anon = publicEnv().supabaseKey;
  if (base) {
    try {
      const res = await fetch(`${base}/auth/v1/oauth/userinfo`, {
        headers: { Authorization: `Bearer ${token}`, ...(anon ? { apikey: anon } : {}) },
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        const info = await res.json().catch(() => null);
        if (info?.sub) userId = String(info.sub);
      } else if (res.status >= 500) {
        unreachable = true;
      }
    } catch {
      unreachable = true;
    }
  }
  if (!userId) {
    const { data, error } = await createAdminClient().auth.getUser(token);
    if (!error && data?.user) userId = data.user.id;
    else if (error && !(error.status && error.status >= 400 && error.status < 500)) unreachable = true;
  }
  if (!userId && unreachable) throw unavailable('Sign-in');

  const exp = jwtExp(token);
  const untilExpiry = exp ? exp * 1000 - Date.now() : TOKEN_TTL;
  tokenCache.set(cacheKey, userId, userId ? Math.max(0, Math.min(TOKEN_TTL, untilExpiry)) : NEGATIVE_TTL);
  return userId;
}

/* Principal                                                                                         */

/** Authenticate a credential. Throws `unauthorized` / `invalid_key`. */
export async function authenticate(credential: string | null): Promise<Principal> {
  if (!credential) {
    throw new ApiError('unauthorized', 'Missing credentials. Send an API key or OAuth token as `Authorization: Bearer ...`.');
  }

  if (credential.startsWith('obk_')) {
    const row = await lookupKeyRow(credential);
    if (!row || row.revoked_at) throw new ApiError('invalid_key', 'API key not recognized or revoked.');
    if (row.expires_at && Date.parse(row.expires_at) < Date.now()) throw new ApiError('invalid_key', 'API key has expired.');
    return {
      type: 'api_key',
      apiKeyId: row.id,
      organizationId: row.organization_id,
      keyWorkspaceIds: row.workspace_ids?.length ? row.workspace_ids : null,
      scopes: row.scopes ?? [],
      userId: null,
    };
  }

  // JWTs start with eyJ. Anything else is not ours: refuse without a network call.
  if (/^eyJ/.test(credential)) {
    const userId = await lookupUserId(credential);
    if (userId) return { type: 'user', userId, scopes: ['*'], apiKeyId: null };
  }
  throw new ApiError('invalid_key', 'Credential not recognized as an Orchly API key or a valid OAuth token.');
}

export function hasScope(principal: Principal, scope: string): boolean {
  const scopes: readonly string[] = principal.scopes;
  return scopes.includes('*') || scopes.includes(scope);
}

/** Stable identity for rate limits and caches. */
export function principalKey(p: Principal): string {
  return p.type === 'api_key' ? `key:${p.apiKeyId}` : `user:${p.userId}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Authorize the target workspace and return its organization. Keys: the workspace must be in the
 * key's organization and allow-list. People: they must be a member.
 */
export async function authorizeWorkspace(principal: Principal, workspaceId: string): Promise<{ workspaceId: string; organizationId: string }> {
  if (!workspaceId) {
    throw new ApiError('workspace_required', 'Name the target workspace with the `X-Workspace-Id` header (or `workspace_id`). List yours at GET /v1/workspaces.');
  }
  if (!UUID.test(workspaceId)) throw new ApiError('workspace_not_found', 'workspace_id must be a workspace UUID.');

  const cacheKey = `${principalKey(principal)}:${workspaceId}`;
  let hit = workspaceCache.get(cacheKey);
  if (hit === undefined) {
    hit = await loadWorkspaceAccess(principal, workspaceId);
    workspaceCache.set(cacheKey, hit, hit ? WORKSPACE_TTL : NEGATIVE_TTL);
  }
  if (!hit) throw new ApiError('workspace_not_found', 'Workspace not found, or this credential cannot access it.');
  return { workspaceId, organizationId: hit.organizationId };
}

async function loadWorkspaceAccess(principal: Principal, workspaceId: string): Promise<{ organizationId: string } | null> {
  const db = createAdminClient();
  if (principal.type === 'api_key') {
    if (principal.keyWorkspaceIds && !principal.keyWorkspaceIds.includes(workspaceId)) return null;
    const { data, error } = await db.from('workspaces').select('organization_id').eq('id', workspaceId).maybeSingle();
    if (error) throw unavailable('Workspace lookup');
    const org = (data as { organization_id?: string } | null)?.organization_id;
    return org && org === principal.organizationId ? { organizationId: org } : null;
  }
  // One query: the membership and the workspace's organization together.
  const { data, error } = await db
    .from('workspace_members')
    .select('workspaces!inner(organization_id)')
    .eq('workspace_id', workspaceId)
    .eq('user_id', principal.userId)
    .maybeSingle();
  if (error) throw unavailable('Workspace lookup');
  const org = (data as { workspaces?: { organization_id?: string } } | null)?.workspaces?.organization_id;
  return org ? { organizationId: org } : null;
}

/** The workspaces a principal can target. */
type TargetWorkspace = Pick<Tables<'workspaces'>, 'id' | 'name' | 'slug' | 'organization_id'>;

export async function accessibleWorkspaces(principal: Principal): Promise<TargetWorkspace[]> {
  const db = createAdminClient();
  if (principal.type === 'api_key') {
    let q = db.from('workspaces').select('id, name, slug, organization_id').eq('organization_id', principal.organizationId).order('name');
    if (principal.keyWorkspaceIds) q = q.in('id', principal.keyWorkspaceIds);
    const { data } = await q;
    return data ?? [];
  }
  const { data } = await db
    .from('workspace_members')
    .select('workspaces(id, name, slug, organization_id)')
    .eq('user_id', principal.userId);
  return (data ?? []).map((r) => r.workspaces).filter((w): w is TargetWorkspace => !!w)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The organization a request without a workspace belongs to (usage, validate). A key has one; a
 * person's is their first workspace's, or null when they have none.
 */
export async function defaultOrganization(principal: Principal): Promise<string | null> {
  if (principal.type === 'api_key') return principal.organizationId;
  const ws = await accessibleWorkspaces(principal);
  return ws[0]?.organization_id ?? null;
}
