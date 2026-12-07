// The REST side: match a request to an endpoint definition, gather its input, run it through the
// pipeline, and write the envelope. Served by the one catch-all route at src/app/api/v1/[[...path]].
import { NextRequest, NextResponse } from 'next/server';
import { requestIp } from '@/lib/security/request-ip';
import { ApiError, errorBody } from './errors';
import { defaultCost, isReply, type Endpoint } from './define';
import { newRequestId, runPipeline } from './pipeline';
import { extractCredential } from './auth';
import { apiEndpoints, endpoints } from './registry';
import { openApiDocument } from './openapi';
import { coerceQuery } from './coerce';
import { goneFor } from './gone';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

interface Compiled { ep: Endpoint; re: RegExp; keys: string[] }

let cache: { version: number; routes: Compiled[] } | null = null;

/** Endpoints compiled to patterns, rebuilt only when one is added. */
function compiled(): Compiled[] {
  if (cache?.version !== apiEndpoints.version()) {
    const routes = endpoints().map((ep) => {
      const keys: string[] = [];
      const pattern = ep.path.replace(/\{(\w+)\}/g, (_, k) => {
        keys.push(k);
        return '([^/]+)';
      });
      return { ep, re: new RegExp(`^${pattern}/?$`), keys };
    });
    // Literal paths beat templated ones (/prompts/bulk before /prompts/{id}).
    routes.sort((a, b) => a.keys.length - b.keys.length);
    cache = { version: apiEndpoints.version(), routes };
  }
  return cache.routes;
}

function match(method: string, path: string): { hit?: { ep: Endpoint; params: Record<string, string> }; allowed: string[] } {
  const allowed = new Set<string>();
  for (const c of compiled()) {
    const m = c.re.exec(path);
    if (!m) continue;
    allowed.add(c.ep.method);
    if (c.ep.method === method) {
      const params = Object.fromEntries(c.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      return { hit: { ep: c.ep, params }, allowed: [...allowed] };
    }
  }
  return { allowed: [...allowed] };
}


function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  if (req.method === 'GET' || req.method === 'DELETE') {
    // DELETE may carry a body (bulk deletes); read it if there is one.
    if (req.method === 'GET' || !req.headers.get('content-length')) return {};
  }
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY_BYTES) throw new ApiError('payload_too_large', `Request bodies are limited to ${MAX_BODY_BYTES / 1024 / 1024} MB.`);
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new ApiError('payload_too_large', `Request bodies are limited to ${MAX_BODY_BYTES / 1024 / 1024} MB.`);
  if (!text.trim()) return {};
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body as Record<string, unknown>;
  } catch {
    throw new ApiError('validation_error', 'The request body must be a JSON object.');
  }
}

function deprecationHeaders(ep: Endpoint): Record<string, string> {
  if (!ep.deprecated) return {};
  return {
    Deprecation: 'true',
    ...(ep.deprecated.sunset ? { Sunset: new Date(ep.deprecated.sunset).toUTCString() } : {}),
    ...(ep.deprecated.successor ? { Link: `</v1${ep.deprecated.successor}>; rel="successor-version"` } : {}),
  };
}

export async function handleRest(req: NextRequest, segments: string[] | undefined): Promise<NextResponse> {
  const requestId = req.headers.get('x-request-id')?.slice(0, 64) || newRequestId();
  const path = '/' + (segments ?? []).join('/');
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: { Allow: 'GET, POST, PATCH, DELETE, OPTIONS' } });
  }
  // The spec is public: it describes the API, it holds no data.
  if (method === 'GET' && (path === '/openapi.json' || path === '/openapi')) {
    return NextResponse.json(openApiDocument(), { headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' } });
  }

  const { hit, allowed } = match(method, path === '/' ? '/me' : path);
  if (!hit) {
    const gone = goneFor(method, path);
    if (gone) {
      return json(410, errorBody('gone', `This endpoint moved in the September 2026 rebuild. Use ${gone.successor}.${gone.note ? ` ${gone.note}` : ''}`, requestId, { successor: gone.successor }), { 'X-Request-Id': requestId });
    }
    if (allowed.length) {
      return json(405, errorBody('method_not_allowed', `${method} is not supported here. Use ${allowed.join(', ')}.`, requestId), { Allow: allowed.join(', '), 'X-Request-Id': requestId });
    }
    return json(404, errorBody('not_found', `No endpoint at ${method} /v1${path}. See /v1/openapi.json.`, requestId), { 'X-Request-Id': requestId });
  }
  const { ep, params } = hit;

  let body: Record<string, unknown>;
  try {
    body = await readBody(req);
  } catch (e) {
    const err = e as ApiError;
    return json(err.status ?? 400, errorBody(err.code ?? 'validation_error', err.message, requestId), { 'X-Request-Id': requestId });
  }

  const query = coerceQuery(ep.input, Object.fromEntries(req.nextUrl.searchParams.entries()));
  const pathParams = coerceQuery(ep.input, params);
  const input: Record<string, unknown> = { ...query, ...body, ...pathParams };
  const workspaceId = req.headers.get('x-workspace-id') || (typeof input.workspace_id === 'string' ? input.workspace_id : null);
  delete input.workspace_id;

  const result = await runPipeline(
    {
      route: `/v1${ep.path}`,
      kind: ep.kind,
      scope: ep.scope,
      feature: ep.feature,
      workspace: ep.workspace !== false,
      cost: defaultCost(ep),
      credits: ep.credits,
      input: ep.input,
    },
    {
      surface: 'rest',
      method,
      credential: extractCredential(req.headers),
      workspaceId,
      input,
      requestId,
      ip: requestIp(req.headers),
      idempotencyKey: req.headers.get('idempotency-key'),
    },
    async (parsed, ctx) => {
      const out = await ep.handler(parsed, ctx);
      if (isReply(out)) {
        return {
          status: out.status ?? ep.status ?? 200,
          body: out.data === undefined && out.status === 204 ? null : { data: out.data ?? null, ...(out.meta ? { meta: out.meta } : {}) },
          headers: out.headers,
        };
      }
      return { status: ep.status ?? 200, body: { data: out ?? null } };
    },
  );

  const headers = { ...result.headers, ...deprecationHeaders(ep) };
  if (result.status === 204) return new NextResponse(null, { status: 204, headers });
  return json(result.status, result.body, headers);
}
