/**
 * Workspace context: who is asking, may they see this workspace, and what every analytics route
 * needs to know about it, answered from Redis in one round trip. SECURITY: `admin` is the
 * service-role client, returned only after membership is proven, and every workspace id handed to
 * Tinybird or an admin query must come from `ctx.workspaceId`, never the request.
 */
import { publicEnv } from '@/lib/public-env';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { getRedis, runAfter } from '@/lib/cache/redis-cache';
import { GA_PROVIDER } from '@/lib/ga4/client';
import {
  claimedWorkspaceRole, REVOCATION_TTL_SECONDS, revocationKey, revokedAt, type MembershipClaims,
} from '@/lib/auth/membership-claims';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import type { Db } from '@/lib/supabase/db';

export interface ContextBrand {
  brand_id: string;
  name: string;
  domain: string | null;
  kind: string; // 'own' | 'competitor'
}

export interface WorkspaceContext {
  userId: string;
  workspaceId: string;
  slug: string;
  organizationId: string | null;
  role: string;
  /** Same value the client plan hook shows ('Free Trial', 'No Plan', ...); null when unresolved. */
  planName: string | null;
  ownBrand: Omit<ContextBrand, 'kind'> | null;
  /** Own + competitor brands (active), own first then by name. Discovered brands are never here. */
  trackedBrands: ContextBrand[];
  topics: Array<{ id: string; name: string }>;
  /** Oldest configured GSC property. */
  gscSiteUrl: string | null;
  /** Latest active google_analytics connection's property_id. */
  gaPropertyId: string | null;
  bingSiteUrl: string | null;
  /** When this body was read from Postgres (ms epoch). See shouldRecheck. */
  builtAt: number;
  /** Service-role client. Safe only because membership was proven first. */
  admin: Db;
}

export type WorkspaceContextResult = WorkspaceContext | { error: string; status: number };

export type WorkspaceRef = { id?: string | null; slug?: string | null };

/** The cached, user-independent part of the context. */
type ContextBody = Omit<WorkspaceContext, 'userId' | 'role' | 'admin'> & { v: string };
type Membership = { workspaceId: string; role: string };
type StoredMembership = Membership & { exp: number };

const MEMBERSHIP_L1_MS = 30_000;
const MEMBERSHIP_TTL_SECONDS = 5 * 60;
const BODY_TTL_SECONDS = 10 * 60;
const VERSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const LOCAL_BODY_MS = 30_000;
const PLAN_MEMO_MS = 60_000;
const NEGATIVE_RECHECK_MS = 60_000;

/*
 * What is cached, and how it goes stale:
 *   L1  in-process Map, 30s        membership per (user, ref). Cleared by invalidateMembership.
 *   wsm:{userId}  Redis hash, 5min membership per ref field ('id:<uuid>' | 'slug:<slug>'), each with
 *                                   its own expiry. Only successes are cached, so adding a member
 *                                   takes effect at once; removal must call invalidateMembership.
 *   wsctxv:{ws}   Redis counter     the context version; invalidateWorkspaceContext INCRs it.
 *   wsctx:{ws}    Redis JSON, 10min the body, stamped with the version it was built under (a stale
 *                                   stamp is a miss). The version lives inside the value, not the key,
 *                                   so an id lookup reads membership, version and body in ONE round trip.
 *
 * Writes that change members, tracked brands, topics or the GSC/Bing/GA4 connection call
 * invalidateWorkspaceContext. Plan changes arrive through the polar-webhook edge function, which
 * cannot import this module, so they show within the body's 10 minute TTL. A miss costs one embedded
 * PostgREST query (plus the subscription RPC when the body is missing); concurrent identical lookups
 * share one resolution. Without Redis, everything reads from Postgres behind a 30s in-process cache.
 *
 * Token claims: when the custom access token hook is enabled, a workspace the verified token lists
 * (and not revoked since issue) skips the membership query. The claim only ever allows.
 */
const memKey = (userId: string) => `wsm:${userId}`;
const verKey = (workspaceId: string) => `wsctxv:${workspaceId}`;
const bodyKey = (workspaceId: string) => `wsctx:${workspaceId}`;
const asVersion = (raw: unknown) => (raw === null || raw === undefined ? '0' : String(raw));

const l1Membership = new Map<string, Membership & { expires: number }>();
const localBodies = new Map<string, { body: ContextBody; expires: number }>();
const planMemo = new Map<string, { planName: string | null; at: number }>();
const inFlight = new Map<string, Promise<WorkspaceContextResult>>();

function l1Get(key: string): Membership | null {
  const hit = l1Membership.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) { l1Membership.delete(key); return null; }
  return { workspaceId: hit.workspaceId, role: hit.role };
}

function l1Set(key: string, m: Membership) {
  if (l1Membership.size > 2000) l1Membership.clear();
  l1Membership.set(key, { ...m, expires: Date.now() + MEMBERSHIP_L1_MS });
}

function validStored(raw: unknown): Membership | null {
  const m = raw as StoredMembership | null | undefined;
  if (!m || typeof m !== 'object' || !m.workspaceId || m.exp < Date.now()) return null;
  return { workspaceId: m.workspaceId, role: m.role };
}

/**
 * The signed-in user's id, verified WITHOUT a network call where possible.
 *
 * getUser() asks the auth server to validate the token. This project signs tokens with ES256 and
 * publishes its public keys, so the signature can be checked locally against a key set the client
 * fetches once and caches. getClaims does exactly that. The fallback is getUser(), so a token
 * this cannot verify locally is still verified rather than trusted.
 */
export async function authenticatedUserId(supabase?: Db): Promise<string | null> {
  return (await authenticatedClaims(supabase))?.sub ?? null;
}

/**
 * The verified claims of the signed-in user's access token (sub always set), or null when signed
 * out. When the token cannot be verified locally the network check supplies the id only.
 */
async function authenticatedClaims(supabase?: Db): Promise<(MembershipClaims & { sub: string }) | null> {
  if (!supabase) {
    const cookieStore = await cookies();
    supabase = createServerClient(
      publicEnv().supabaseUrl,
      publicEnv().supabaseKey,
      { cookies: { get: (n: string) => cookieStore.get(n)?.value, set: () => {}, remove: () => {} } },
    );
  }
  try {
    const { data } = await supabase.auth.getClaims();
    const claims = (data as { claims?: MembershipClaims } | null)?.claims;
    if (claims?.sub) return claims as MembershipClaims & { sub: string };
  } catch {
    // Falls through to the network check rather than failing the request.
  }
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ? { sub: user.id } : null;
}

/**
 * Resolve the signed-in user's context for a workspace referenced by id or slug. Errors: 400 no ref,
 * 401 not signed in, 404 no such workspace, 403 not a member, 500 lookup failed.
 *
 * `refresh: true` rebuilds the body from Postgres (membership may still come from cache). Use it
 * when a cached "not configured" answer is about to become a 404: connections made from the browser
 * (GSC site pick, GA4 property) cannot invalidate the context, so a negative is re-checked once
 * before it is believed.
 */
export async function getWorkspaceContext(
  ref: WorkspaceRef,
  opts: { refresh?: boolean } = {},
): Promise<WorkspaceContextResult> {
  const col: 'id' | 'slug' | null = ref.id ? 'id' : ref.slug ? 'slug' : null;
  if (!col) return { error: 'Workspace required', status: 400 };
  const value = (col === 'id' ? ref.id : ref.slug) as string;

  const claims = await authenticatedClaims();
  if (!claims) return { error: 'Unauthorized', status: 401 };
  const userId = claims.sub;

  const refresh = !!opts.refresh;
  const key = `${userId}:${col}:${value}:${refresh ? 'r' : ''}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = resolveContext(userId, col, value, refresh, claims).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

async function resolveContext(
  userId: string, col: 'id' | 'slug', value: string, refresh: boolean, claims: MembershipClaims,
): Promise<WorkspaceContextResult> {
  const field = `${col}:${value}`;
  const l1Key = `${userId}:${field}`;
  const redis = getRedis();
  const admin = getSupabaseAdmin();

  let mem = l1Get(l1Key);
  let version: string | null = null;
  let body: ContextBody | null = null;
  // The user's revocation stamp: undefined until read successfully (the token claim is unusable).
  let revoked: number | null | undefined;

  if (redis) {
    try {
      if (col === 'id') {
        // Membership, version, body and revocation stamp in one pipelined round trip.
        const [m, [v, b, r]] = await Promise.all([
          mem ? Promise.resolve(null) : redis.hget(memKey(userId), field),
          redis.mget<[string | number | null, ContextBody | null, string | number | null]>(
            verKey(value), bodyKey(value), revocationKey(userId),
          ),
        ]);
        mem = mem ?? validStored(m);
        version = asVersion(v);
        body = b;
        revoked = revokedAt(r);
      } else {
        mem = mem ?? validStored(await redis.hget(memKey(userId), field));
        if (mem) {
          const [v, b] = await redis.mget<[string | number | null, ContextBody | null]>(
            verKey(mem.workspaceId), bodyKey(mem.workspaceId),
          );
          version = asVersion(v);
          body = b;
        }
      }
    } catch (e) {
      log.warn('redis read failed (using Postgres)', { error: errorMessage(e) });
      version = null;
      body = null;
      revoked = undefined;
    }
  } else {
    const wsId = col === 'id' ? value : mem?.workspaceId;
    const local = wsId ? localBodies.get(wsId) : undefined;
    if (local && local.expires > Date.now()) { body = local.body; version = local.body.v; }
  }

  const bodyValid = !refresh && !!body && version !== null && body.v === version;

  // The token vouches for this workspace: membership needs no query. Not cached anywhere, so a
  // revocation stamped after this request still applies to the next one.
  if (!mem && bodyValid && col === 'id') {
    const role = claimedWorkspaceRole(claims, value, revoked);
    if (role) return finish(body!, { workspaceId: value, role }, userId, admin);
  }

  // Warm path: no Postgres at all.
  if (mem && bodyValid) {
    l1Set(l1Key, mem);
    return finish(body!, mem, userId, admin);
  }

  // Body is good, only this user's membership is unproven: one small query.
  if (bodyValid) {
    const proven = await loadMembership(admin, col, value, userId);
    if ('error' in proven) return proven;
    remember(redis, userId, field, l1Key, proven);
    return finish(body!, proven, userId, admin);
  }

  // Full miss.
  const loaded = await loadFromPostgres(admin, col, value, userId);
  if ('error' in loaded) return loaded;
  remember(redis, userId, field, l1Key, loaded.membership);

  if (version === null && redis) {
    // Slug path without a cached membership never read the version. Read it after the load; an
    // invalidation landing inside that window is covered by the body TTL.
    try { version = asVersion(await redis.get(verKey(loaded.membership.workspaceId))); } catch { /* not stored */ }
  }
  const fresh: ContextBody = { ...loaded.body, v: version ?? '0' };
  if (loaded.cacheable) {
    if (redis && version !== null) runAfter(redis.set(bodyKey(fresh.workspaceId), fresh, { ex: BODY_TTL_SECONDS }));
    if (!redis) localBodies.set(fresh.workspaceId, { body: fresh, expires: Date.now() + LOCAL_BODY_MS });
  }
  return finish(fresh, loaded.membership, userId, admin);
}

function remember(redis: ReturnType<typeof getRedis>, userId: string, field: string, l1Key: string, m: Membership) {
  l1Set(l1Key, m);
  if (!redis) return;
  const stored: StoredMembership = { ...m, exp: Date.now() + MEMBERSHIP_TTL_SECONDS * 1000 };
  runAfter(Promise.all([
    redis.hset(memKey(userId), { [field]: stored }),
    redis.expire(memKey(userId), MEMBERSHIP_TTL_SECONDS),
  ]));
}

function finish(body: ContextBody, mem: Membership, userId: string, admin: Db): WorkspaceContext {
  rememberPlanName(body.workspaceId, body.planName);
  const { v: _v, ...rest } = body;
  return { ...rest, userId, role: mem.role, admin };
}

type MembershipRow = { id: string; workspace_members: { user_id: string; role: string }[] | null };

/** Membership only, for a user whose context body is already cached. */
async function loadMembership(
  admin: Db, col: 'id' | 'slug', value: string, userId: string,
): Promise<Membership | { error: string; status: number }> {
  const { data, error } = await admin
    .from('workspaces')
    .select('id, workspace_members(user_id, role)')
    .eq(col, value)
    .eq('workspace_members.user_id', userId)
    .maybeSingle();
  if (error) return lookupFailed(error);
  return membershipOf(data as MembershipRow | null);
}

/** A malformed id (22P02) is an unknown workspace, as it always was; anything else is a real failure. */
function lookupFailed(error: { code?: string; message: string }): { error: string; status: number } {
  if (error.code === '22P02') return { error: 'Workspace not found', status: 404 };
  log.warn('workspace lookup failed', { detail: error.message });
  return { error: 'Workspace lookup failed', status: 500 };
}

/*
 * Embedding the membership rather than joining with !inner keeps the outcomes distinguishable: no
 * row means the ref is wrong (404), a row with no members means this user is not one (403).
 */
function membershipOf(row: MembershipRow | null): Membership | { error: string; status: number } {
  if (!row) return { error: 'Workspace not found', status: 404 };
  const m = row.workspace_members?.[0];
  if (!m) return { error: 'Access denied', status: 403 };
  return { workspaceId: row.id, role: m.role ?? 'member' };
}

type FullRow = MembershipRow & {
  slug: string;
  organization_id: string | null;
  workspace_brands: { id: string; canonical_name: string | null; primary_domain: string | null; kind: string }[] | null;
  ai_topics: { id: string; name: string }[] | null;
  gsc_site_configs: { site_url: string }[] | null;
  bing_site_configs: { site_url: string }[] | null;
  connections: { config: { property_id?: unknown } | null }[] | null;
};

/**
 * Everything in one embedded query. The embedded filters reproduce the semantics of the helpers
 * this replaces: fetchTrackedBrands (active own + competitor, by name), the GSC
 * primary site (oldest by created_at), the Bing site (any one), and gaProperty's property (latest
 * active google_analytics connection).
 */
async function loadFromPostgres(
  admin: Db, col: 'id' | 'slug', value: string, userId: string,
): Promise<{ membership: Membership; body: Omit<ContextBody, 'v'>; cacheable: boolean } | { error: string; status: number }> {
  const { data, error } = await admin
    .from('workspaces')
    .select(
      'id, slug, organization_id, workspace_members(user_id, role), '
      + 'workspace_brands(id, canonical_name, primary_domain, kind), ai_topics(id, name), '
      + 'gsc_site_configs(site_url, created_at), bing_site_configs(site_url), connections(config, updated_at)',
    )
    .eq(col, value)
    .eq('workspace_members.user_id', userId)
    .eq('workspace_brands.is_active', true)
    .in('workspace_brands.kind', ['own', 'competitor'])
    .order('kind', { referencedTable: 'workspace_brands', ascending: true })
    .order('canonical_name', { referencedTable: 'workspace_brands', ascending: true })
    .order('created_at', { referencedTable: 'gsc_site_configs', ascending: true })
    .limit(1, { referencedTable: 'gsc_site_configs' })
    .limit(1, { referencedTable: 'bing_site_configs' })
    .eq('connections.provider', GA_PROVIDER)
    .eq('connections.is_active', true)
    .order('updated_at', { referencedTable: 'connections', ascending: false })
    .limit(1, { referencedTable: 'connections' })
    .maybeSingle();
  if (error) return lookupFailed(error);

  const row = data as FullRow | null;
  const membership = membershipOf(row);
  if ('error' in membership) return membership;

  const trackedBrands: ContextBrand[] = (row!.workspace_brands ?? []).map((b) => ({
    brand_id: b.id, name: b.canonical_name ?? '', domain: b.primary_domain ?? null, kind: b.kind,
  }));
  // Rows arrive by (kind, name), which puts 'competitor' before 'own'; move own to the front.
  trackedBrands.sort((a, b) => Number(b.kind === 'own') - Number(a.kind === 'own'));
  const own = trackedBrands.find((b) => b.kind === 'own');
  const propertyId = row!.connections?.[0]?.config?.property_id;

  // Plan: a second hop, only on a body miss. A failed RPC leaves planName null and the body
  // uncached, so a transient error cannot lock a paying workspace out for the TTL.
  let planName: string | null = null;
  let cacheable = true;
  if (row!.organization_id) {
    const { data: sub, error: subErr } = await admin.rpc('get_organization_subscription_data', {
      p_organization_id: row!.organization_id,
    });
    if (subErr) cacheable = false;
    else planName = (Array.isArray(sub) ? sub[0] : sub)?.plan_name ?? null;
  }

  return {
    membership,
    cacheable,
    body: {
      workspaceId: row!.id,
      slug: row!.slug,
      organizationId: row!.organization_id ?? null,
      planName,
      ownBrand: own ? { brand_id: own.brand_id, name: own.name, domain: own.domain } : null,
      trackedBrands,
      topics: (row!.ai_topics ?? []).map((t) => ({ id: t.id, name: t.name })),
      gscSiteUrl: row!.gsc_site_configs?.[0]?.site_url ?? null,
      gaPropertyId: propertyId ? String(propertyId) : null,
      bingSiteUrl: row!.bing_site_configs?.[0]?.site_url ?? null,
      builtAt: Date.now(),
    },
  };
}

/**
 * Whether a cached negative ("no GSC site", "no GA4 property") is old enough to re-check with
 * getWorkspaceContext(ref, { refresh: true }) before answering 404. Bounds the re-check to once a
 * minute per workspace for workspaces that genuinely have no connection.
 */
export function shouldRecheck(ctx: WorkspaceContext): boolean {
  return Date.now() - (ctx.builtAt ?? 0) > NEGATIVE_RECHECK_MS;
}

/**
 * Retire the cached context of a workspace (brands, topics, connections, plan). Call it from any
 * write path that changes those. Best-effort and cheap: one INCR.
 */
export async function invalidateWorkspaceContext(workspaceId: string | null | undefined): Promise<void> {
  if (!workspaceId) return;
  localBodies.delete(workspaceId);
  planMemo.delete(workspaceId);
  const redis = getRedis();
  if (!redis) return;
  try {
    await Promise.all([redis.incr(verKey(workspaceId)), redis.expire(verKey(workspaceId), VERSION_TTL_SECONDS)]);
  } catch (e) {
    log.warn('invalidate failed (body TTL covers it)', { error: errorMessage(e) });
  }
}

/**
 * Forget a user's cached memberships so a removal or role change applies on their next request.
 * With a workspaceId only that workspace's entries go; without, all of the user's. Other instances'
 * 30s L1 entries still run out on their own. Either way it also stamps the user's revocation time,
 * so no access token issued before now vouches for any workspace (lib/auth/membership-claims).
 */
export async function invalidateMembership(userId: string | null | undefined, workspaceId?: string | null): Promise<void> {
  if (!userId) return;
  for (const [k, m] of l1Membership) {
    if (k.startsWith(`${userId}:`) && (!workspaceId || m.workspaceId === workspaceId)) l1Membership.delete(k);
  }
  const redis = getRedis();
  if (!redis) return;
  try {
    // Access tokens issued before this moment stop vouching for any of this user's workspaces.
    await redis.set(revocationKey(userId), Date.now(), { ex: REVOCATION_TTL_SECONDS });
    if (!workspaceId) { await redis.del(memKey(userId)); return; }
    const all = (await redis.hgetall<Record<string, StoredMembership>>(memKey(userId))) ?? {};
    const fields = Object.entries(all).filter(([, m]) => m?.workspaceId === workspaceId).map(([f]) => f);
    if (fields.length) await redis.hdel(memKey(userId), ...fields);
  } catch (e) {
    log.warn('membership invalidate failed', { error: errorMessage(e) });
  }
}

/*
 * Plan names seen recently in this instance, so workspaceCanAccess right after a context lookup
 * (the common route shape) costs nothing.
 */
function rememberPlanName(workspaceId: string, planName: string | null) {
  if (planMemo.size > 1000) planMemo.clear();
  planMemo.set(workspaceId, { planName, at: Date.now() });
}

/**
 * The workspace's plan from the context caches, WITHOUT a membership check (callers have done
 * their own). undefined means unknown here; the caller falls back to its own lookup.
 */
export async function cachedWorkspacePlan(workspaceId: string): Promise<string | null | undefined> {
  const memo = planMemo.get(workspaceId);
  if (memo && Date.now() - memo.at < PLAN_MEMO_MS) return memo.planName;
  const redis = getRedis();
  if (!redis) return undefined;
  try {
    const [v, b] = await redis.mget<[string | number | null, ContextBody | null]>(verKey(workspaceId), bodyKey(workspaceId));
    if (b && b.v === asVersion(v)) {
      rememberPlanName(workspaceId, b.planName);
      return b.planName;
    }
  } catch { /* unknown */ }
  return undefined;
}

/** Record a plan resolved outside the context (the entitlements fallback), for the memo above. */
export function notePlanName(workspaceId: string, planName: string) {
  rememberPlanName(workspaceId, planName);
}

/** Test-only: drop in-process state between cases. */
export function __resetWorkspaceContextForTests() {
  l1Membership.clear();
  localBodies.clear();
  planMemo.clear();
  inFlight.clear();
}
