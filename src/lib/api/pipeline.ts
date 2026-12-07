// The one path every public API and MCP call takes:
//   authenticate -> scope -> workspace -> plan + feature -> rate limit -> validate -> credits
//     -> idempotency -> handler -> envelope + headers -> (after the response) usage, audit
// REST and MCP both call `runPipeline` in-process, so each call authenticates once and MCP traffic
// is counted as MCP.
import { randomUUID } from 'crypto';
import { after } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/api-auth';
import { getOrganizationPlanName } from '@/lib/entitlements/server';
import { apiHourlyLimit, canAccessFeature, type FeatureKey } from '@/lib/entitlements/features';
import { requireCredits, isInsufficientCredits } from '@/lib/services/credits';
import type { UsageFeature } from '@/lib/services/usage-features';
import { ApiError, errorBody, toApiError, unavailable } from './errors';
import { accessibleWorkspaces, authenticate, authorizeWorkspace, defaultOrganization, hasScope, principalKey, type Principal } from './auth';
import { consume, consumeAuthFailure, rateLimitHeaders, type RateLimitResult } from './ratelimit';
import { claimIdempotency } from './idempotency';
import { recordUsage } from './usage';
import { TtlCache } from '@/lib/cache/ttl-cache';
import type { ApiContext, EndpointKind } from './define';
import type { ApiScope } from './scopes';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

/** What the pipeline needs to know about the thing being called (an endpoint or an MCP tool). */
export interface Callable {
  /** Route template ("/v1/prompts/{id}") or MCP tool name, for usage and audit. */
  route: string;
  kind: EndpointKind;
  scope?: ApiScope;
  feature?: FeatureKey;
  workspace: boolean;
  cost: number;
  credits?: { feature: UsageFeature; estimate: number };
  input?: z.ZodType<Record<string, unknown>>;
}

export interface PipelineCall {
  surface: 'rest' | 'mcp';
  method: string;
  credential: string | null;
  /** Already-authenticated principal (MCP authenticates once per request). */
  principal?: Principal;
  /** Explicit workspace: X-Workspace-Id header, workspace_id param or MCP argument. */
  workspaceId?: string | null;
  input: Record<string, unknown>;
  requestId?: string;
  ip?: string | null;
  idempotencyKey?: string | null;
}

export interface PipelineResult {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

const planCache = new TtlCache<string | null>(5_000);
const PLAN_TTL = 60_000;

async function planFor(organizationId: string): Promise<string | null> {
  if (!organizationId) return null;
  const hit = planCache.get(organizationId);
  if (hit !== undefined) return hit;
  const plan = await getOrganizationPlanName(createAdminClient(), organizationId).catch(() => {
    throw unavailable('Plan lookup');
  });
  // Only a resolved plan is remembered, so an upgrade takes effect on the next request.
  if (plan) planCache.set(organizationId, plan, PLAN_TTL);
  return plan;
}

/*
 * A credential that can reach exactly one workspace does not have to name it: a key pinned to one
 * workspace, or a person who belongs to one. Anything broader must say which.
 */
async function defaultWorkspace(principal: Principal): Promise<string | null> {
  if (principal.type === 'api_key' && principal.keyWorkspaceIds?.length === 1) return principal.keyWorkspaceIds[0];
  const ws = await accessibleWorkspaces(principal);
  return ws.length === 1 ? ws[0].id : null;
}

function validationDetails(err: z.ZodError) {
  return err.issues.map((i) => ({ field: i.path.join('.') || null, message: i.message }));
}

export function newRequestId(): string {
  return `req_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

/**
 * Run a call through every shared step. `run` receives the validated input and the context and
 * returns the handler's result; the caller shapes it into its own wire format.
 */
export async function runPipeline(
  target: Callable,
  call: PipelineCall,
  run: (input: Record<string, unknown>, ctx: ApiContext) => Promise<{ status: number; body: unknown; headers?: Record<string, string> }>,
): Promise<PipelineResult> {
  const requestId = call.requestId || newRequestId();
  const started = Date.now();
  const headers: Record<string, string> = { 'X-Request-Id': requestId };
  let principal: Principal | null = call.principal ?? null;
  let organizationId = '';
  let workspaceId = '';
  let status = 500;

  const fail = (e: ApiError): PipelineResult => {
    status = e.status;
    return { status, body: errorBody(e.code, e.message, requestId, e.details), headers: { ...headers, ...(e.headers ?? {}) } };
  };

  try {
    // 1 authenticate
    if (!principal) {
      try {
        principal = await authenticate(call.credential);
      } catch (e) {
        // Only a refused credential counts as a failed attempt; our own outage (503) does not.
        if (call.ip && e instanceof ApiError && e.status === 401 && !(await consumeAuthFailure(call.ip))) {
          throw new ApiError('rate_limited', 'Too many failed authentication attempts. Check your credential and retry later.', undefined, { 'Retry-After': '60' });
        }
        throw e;
      }
    }

    // 2 scope
    if (target.scope && !hasScope(principal, target.scope)) {
      throw new ApiError('insufficient_scope', `This credential is missing the "${target.scope}" scope.`, { required: target.scope });
    }

    // 3 workspace (and so the organization)
    if (target.workspace) {
      const wanted = (call.workspaceId ?? '').trim() || (await defaultWorkspace(principal)) || '';
      ({ workspaceId, organizationId } = await authorizeWorkspace(principal, wanted));
    } else {
      organizationId = (await defaultOrganization(principal)) ?? '';
    }

    // 4 plan + feature
    const planName = await planFor(organizationId);
    if (target.feature && !canAccessFeature(planName, target.feature)) {
      throw new ApiError('upgrade_required', `Your plan does not include ${target.feature.replace('_', ' ')}.`, { feature: target.feature, plan: planName });
    }

    // 5 rate limit: the organization's bucket, else the person's
    const bucket = organizationId ? `org:${organizationId}` : principalKey(principal);
    const rl: RateLimitResult = await consume(bucket, apiHourlyLimit(planName), target.cost);
    Object.assign(headers, rateLimitHeaders(rl));
    if (!rl.ok) {
      const retry = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
      throw new ApiError('rate_limited', 'Rate limit reached for this organization. Retry after the time in Retry-After.', { retry_after: retry }, { 'Retry-After': String(retry) });
    }

    // 6 validate
    let input = call.input;
    if (target.input) {
      const parsed = target.input.safeParse(call.input);
      if (!parsed.success) throw new ApiError('validation_error', 'The request has invalid parameters.', validationDetails(parsed.error));
      input = parsed.data;
    }

    const db = createAdminClient();

    // 7 credits, before any money is spent
    if (target.credits && organizationId) {
      try {
        await requireCredits(db, organizationId, target.credits.feature, target.credits.estimate);
      } catch (e) {
        if (isInsufficientCredits(e)) {
          throw new ApiError('insufficient_credits', 'Not enough credits for this request. Top up in Settings > Billing.', { needed: e.needed, available: e.available });
        }
        throw e;
      }
    }

    // 8 idempotency (writes only)
    const idem = call.idempotencyKey && target.kind !== 'read'
      ? await claimIdempotency(`${principalKey(principal)}:${workspaceId}`, call.idempotencyKey, { route: target.route, method: call.method, input: call.input })
      : null;
    if (idem?.replay) {
      status = idem.replay.status;
      return { status, body: idem.replay.body, headers: { ...headers, 'Idempotent-Replayed': 'true' } };
    }

    // 9 handler
    const ctx: ApiContext = {
      db,
      principal,
      workspaceId,
      organizationId,
      planName,
      userId: principal.userId,
      apiKeyId: principal.apiKeyId,
      requestId,
      surface: call.surface,
      params: toSearchParams(call.input),
    };
    let out: { status: number; body: unknown; headers?: Record<string, string> };
    try {
      out = await run(input, ctx);
    } catch (e) {
      await idem?.release();
      throw e;
    }
    status = out.status;
    await idem?.complete(out.status, out.body);
    return { status, body: out.body, headers: { ...headers, ...(out.headers ?? {}) } };
  } catch (e) {
    const known = toApiError(e);
    if (known) return fail(known);
    void log.error(`${call.surface} ${target.route} ${requestId} failed`, e);
    return fail(new ApiError('internal', 'Something went wrong on our side. Quote the request_id if you contact support.'));
  } finally {
    // 10 after the response: usage and the audit trail. Never on the request's critical path.
    const p = principal;
    const org = organizationId;
    const ws = workspaceId;
    const ms = Date.now() - started;
    const writeAudit = target.kind !== 'read' && org;
    if (p) {
      runAfter(async () => {
        await recordUsage({ organizationId: org, workspaceId: ws || null, apiKeyId: p.apiKeyId, surface: call.surface, route: target.route });
        if (writeAudit) await audit({ org, ws, p, surface: call.surface, method: call.method, route: target.route, status, ip: call.ip ?? null, requestId, ms });
      });
    }
  }
}

function toSearchParams(input: Record<string, unknown>): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(input ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) sp.set(k, v.map(String).join(','));
    else if (typeof v !== 'object') sp.set(k, String(v));
  }
  return sp;
}

/** Next's after() when inside a request; a detached promise elsewhere (tests, scripts). */
function runAfter(fn: () => Promise<void>) {
  const safe = () => fn().catch((e) => log.warn('post-response work failed', { error: errorMessage(e) }));
  try {
    after(safe);
  } catch {
    void safe();
  }
}

async function audit(a: {
  org: string; ws: string; p: Principal; surface: 'rest' | 'mcp'; method: string; route: string;
  status: number; ip: string | null; requestId: string; ms: number;
}) {
  const { error } = await createAdminClient().from('api_audit_log').insert({
    organization_id: a.org,
    workspace_id: a.ws || null,
    api_key_id: a.p.apiKeyId,
    user_id: a.p.userId,
    surface: a.surface,
    method: a.method,
    route: a.route,
    status: a.status,
    ip: a.ip,
    detail: { request_id: a.requestId, duration_ms: a.ms },
  });
  if (error) log.warn('audit write failed', { detail: error.message });
}
