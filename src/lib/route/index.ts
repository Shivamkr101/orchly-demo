/**
 * One definition per app route: who may call it, its zod input, and the handler. Sign-in, workspace
 * membership, input parsing, Server-Timing and the error response live here once. Errors answer
 * `{ error, code }`, the shape the browser reads; the public API (src/lib/api) has its own envelope.
 */
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { createAuthenticatedClient, createStrictlyAuthenticatedClient } from '@/lib/supabase/api-auth';
import { authenticatedUserId, getWorkspaceContext, type WorkspaceContext, type WorkspaceRef } from '@/lib/workspace-context';
import { serverTiming, type ServerTiming } from '@/lib/perf/server-timing';
import { OpError } from '@/lib/ops/types';
import { opErrorStatus } from '@/lib/ops/define';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { isAppOwner } from '@/lib/app-owner';
import { log } from '@/lib/log';
import { RouteError } from './error';
import type { Db } from '@/lib/supabase/db';

/**
 *   member  signed in and a member of the workspace the request names (the default)
 *   admin   same, with the admin role
 *   user    signed in; no workspace
 *   owner   an operator of this install (APP_OWNER_EMAILS), checked against a live session
 *   public  anyone; the handler does its own check (a token, a signature) if it needs one
 */
export type Access = 'member' | 'admin' | 'user' | 'owner' | 'public';

/** Browser cache for successful reads; server-side caches are keyed by data version. */
export { RouteError };

const READ_CACHE_CONTROL = 'private, max-age=60, stale-while-revalidate=300';

type Schema = z.ZodTypeAny;
type Out<S> = S extends Schema ? z.output<S> : undefined;

interface Spec<Q extends Schema | undefined, B extends Schema | undefined, P extends Schema | undefined, A extends Access> {
  access?: A;
  /** Ask the auth server whether the session is still live (billing, credentials, deletions). */
  strict?: boolean;
  query?: Q;
  body?: B;
  params?: P;
  /** Status for plain data returned by the handler. */
  status?: 200 | 201 | 202;
  /** Let the browser reuse a successful GET for a minute. */
  cache?: boolean;
  /**
   * The workspace is the one this row belongs to (`table`; its id is `param`, default `id`, from the
   * path, the query or the JSON body). Looked up with the caller's own client, so a row in another
   * workspace is simply not found.
   */
  row?: RowSpec;
}

type RowSpec = { table: WorkspaceTable; param?: string };

/** Workspace-owned tables whose rows routes address by id. */
type WorkspaceTable =
  | 'agent_threads' | 'agent_triggers' | 'ai_competitors' | 'ai_prompt_executions' | 'ai_prompts' | 'ai_topics' | 'site_health_sites'
  | 'brain_files' | 'brain_groups' | 'brain_items' | 'canvases' | 'connections' | 'content_idea_runs' | 'skills'
  | 'social_listening_serp_keywords' | 'social_listening_thread_mentions' | 'social_listening_tracked_keywords';

interface BaseCtx<Q, B, P> {
  req: NextRequest;
  query: Q;
  body: B;
  params: P;
  /** Time a step for the Server-Timing header. */
  time: ServerTiming['time'];
}

interface MemberCtx<Q, B, P> extends BaseCtx<Q, B, P> {
  userId: string;
  workspaceId: string;
  ws: WorkspaceContext;
  /** Service-role client. Safe because membership was proven; filter every query by workspaceId. */
  db: Db;
}

interface UserCtx<Q, B, P> extends BaseCtx<Q, B, P> {
  userId: string;
  /** The caller's own client: row-level security applies. */
  db: Db;
}

interface OwnerCtx<Q, B, P> extends BaseCtx<Q, B, P> {
  userId: string;
  /** Service-role client: owner routes read across workspaces. */
  db: Db;
  /** The operator's own session client, for checks on the session itself (its MFA level). */
  session: Db;
}

type Ctx<A extends Access, Q, B, P> =
  A extends 'member' | 'admin' ? MemberCtx<Q, B, P>
    : A extends 'user' ? UserCtx<Q, B, P>
      : A extends 'owner' ? OwnerCtx<Q, B, P>
        : BaseCtx<Q, B, P>;

type NextContext = { params: Promise<Record<string, string | string[] | undefined>> };

/**
 * A route handler. Return data (sent as JSON), a Response (sent as is), or nothing (204). Throw
 * RouteError or OpError to refuse; anything else is logged and answered 500 without its message.
 *
 *   export const GET = route({ query: z.object({ days: z.coerce.number().default(28) }), cache: true },
 *     async ({ query, workspaceId, db }) => listThings(db, workspaceId, query.days));
 */
export function route<
  A extends Access = 'member',
  Q extends Schema | undefined = undefined,
  B extends Schema | undefined = undefined,
  P extends Schema | undefined = undefined,
>(
  spec: Spec<Q, B, P, A>,
  handler: (ctx: Ctx<A, Out<Q>, Out<B>, Out<P>>) => Promise<unknown>,
): (req: NextRequest, context: NextContext) => Promise<Response> {
  const access: Access = spec.access ?? 'member';

  return async (req, context) => {
    const t = serverTiming();
    try {
      const rawParams = (await context?.params) ?? {};
      const rawQuery = Object.fromEntries(req.nextUrl.searchParams);
      const workspaceScoped = access === 'member' || access === 'admin';
      const rawBody = spec.body ? await readBody(req) : undefined;

      const base = {
        req,
        query: parse(spec.query, rawQuery),
        body: parse(spec.body, rawBody),
        params: parse(spec.params, rawParams),
        time: t.time,
      };

      let ctx: object = base;
      if (workspaceScoped) {
        const rowKey = spec.row?.param ?? 'id';
        const named = spec.row ? (rawParams[rowKey] ?? rawQuery[rowKey]) !== undefined : isNamed(workspaceRef(rawParams, rawQuery));
        const body = rawBody ?? (named ? undefined : await peekJson(req));
        const ref = spec.row ? await rowWorkspace(spec.row, rawParams, rawQuery, body) : workspaceRef(rawParams, rawQuery, body);
        const ws = await t.time('ctx', member(ref, access === 'admin'));
        ctx = { ...base, userId: ws.userId, workspaceId: ws.workspaceId, ws, db: ws.admin };
      } else if (access === 'user') {
        const { client, user } = await (spec.strict ? createStrictlyAuthenticatedClient() : createAuthenticatedClient());
        if (!client || !user) throw new RouteError(401, 'Unauthorized');
        ctx = { ...base, userId: user.id, db: client };
      } else if (access === 'owner') {
        const { client, user } = await createStrictlyAuthenticatedClient();
        if (!client || !user) throw new RouteError(401, 'Unauthorized');
        if (!isAppOwner(user.email)) throw new RouteError(403, 'Forbidden');
        ctx = { ...base, userId: user.id, db: getSupabaseAdmin(), session: client };
      }

      const out = await handler(ctx as Ctx<A, Out<Q>, Out<B>, Out<P>>);
      const res = out instanceof Response
        ? out
        : out === undefined
          ? new NextResponse(null, { status: 204 })
          : NextResponse.json(out, { status: spec.status ?? 200 });
      res.headers.append('Server-Timing', t.header());
      if (spec.cache && req.method === 'GET' && res.ok && !res.headers.has('Cache-Control')) {
        res.headers.set('Cache-Control', READ_CACHE_CONTROL);
      }
      return res;
    } catch (e) {
      return t.json(...failure(e, req));
    }
  };
}

/** Input that fails its schema is the caller's mistake: 400 naming the first bad field. */
function parse<S extends Schema | undefined>(schema: S, value: unknown): Out<S> {
  if (!schema) return undefined as Out<S>;
  const result = schema.safeParse(value);
  if (result.success) return result.data as Out<S>;
  const issue = result.error.issues[0];
  const where = issue?.path.join('.');
  throw new RouteError(400, where ? `${where}: ${issue.message}` : (issue?.message ?? 'Invalid input'));
}

/**
 * A JSON body read from a copy, for the workspace reference only; the handler can still read it.
 * Uploads are never copied: they name their workspace in the query.
 */
async function peekJson(req: NextRequest): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  if ((req.headers.get('content-type') ?? '').startsWith('multipart/')) return undefined;
  try {
    return JSON.parse(await req.clone().text());
  } catch {
    return undefined;
  }
}

async function readBody(req: NextRequest): Promise<unknown> {
  const text = await req.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new RouteError(400, 'Request body is not valid JSON');
  }
}

/** The workspace a request names, under any of the names the app's clients send it as. */
function workspaceRef(...sources: unknown[]): WorkspaceRef {
  const pick = (keys: string[]) => {
    for (const source of sources) {
      if (!source || typeof source !== 'object') continue;
      for (const key of keys) {
        const v = (source as Record<string, unknown>)[key];
        if (typeof v === 'string' && v) return v;
      }
    }
    return null;
  };
  const id = pick(['workspace_id', 'workspaceId']);
  const slug = pick(['workspace', 'workspace_slug', 'workspaceSlug']);
  // Some clients send the id under `workspace`; a slug is never shaped like a UUID.
  if (!id && slug && UUID.test(slug)) return { id: slug, slug: null };
  return { id, slug };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isNamed = (ref: WorkspaceRef) => !!(ref.id || ref.slug);

async function rowWorkspace(row: RowSpec, params: Record<string, unknown>, query: Record<string, string>, body: unknown): Promise<WorkspaceRef> {
  const { client } = await createAuthenticatedClient();
  if (!client) throw new RouteError(401, 'Unauthorized');
  const key = row.param ?? 'id';
  const id = params[key] ?? query[key] ?? (body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined);
  if (typeof id !== 'string' || !id || id === 'undefined') throw new RouteError(400, `${key} is required`);
  const { data } = await client.from(row.table).select('workspace_id').eq('id', id).maybeSingle();
  if (!data?.workspace_id) throw new RouteError(404, 'Not found');
  return { id: data.workspace_id };
}

async function member(ref: WorkspaceRef, admin: boolean): Promise<WorkspaceContext> {
  if (!isNamed(ref)) {
    if (!(await authenticatedUserId())) throw new RouteError(401, 'Unauthorized');
    throw new RouteError(400, 'workspace_id is required', 'workspace_required');
  }
  const ctx = await getWorkspaceContext(ref);
  if ('error' in ctx) {
    // A workspace that does not exist answers like one the caller cannot see.
    if (ctx.status === 401) throw new RouteError(401, 'Unauthorized');
    if (ctx.status === 403 || ctx.status === 404) throw new RouteError(403, 'Forbidden');
    throw new RouteError(ctx.status, ctx.error);
  }
  if (admin && ctx.role !== 'admin') throw new RouteError(403, 'Only workspace admins can do this.');
  return ctx;
}

function failure(e: unknown, req: NextRequest): [{ error: string; code: string }, ResponseInit] {
  if (e instanceof RouteError) return [{ error: e.message, code: e.code }, { status: e.status }];
  if (e instanceof OpError) return [{ error: e.message, code: e.code }, { status: opErrorStatus(e) }];
  void log.error('Route failed', e, { method: req.method, path: req.nextUrl.pathname });
  return [{ error: 'Something went wrong', code: 'internal' }, { status: 500 }];
}
