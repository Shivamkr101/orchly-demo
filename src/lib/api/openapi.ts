// The OpenAPI 3.1 document for the public API, generated from the endpoint registry, served at
// GET /v1/openapi.json. It cannot drift from the API because it is made from the same definitions
// the router validates requests with.
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { endpoints } from './registry';
import { defaultCost, type Endpoint } from './define';
import { API_SCOPES, SCOPE_LABELS } from './scopes';
import { ERROR_STATUS } from './errors';
import { isCloud } from '@/lib/edition';

type Json = Record<string, unknown>;
/** The parts of a generated JSON Schema object the document reads. */
type ObjectSchema = Json & { properties?: Record<string, Json>; required?: string[]; description?: string };

function jsonSchema(schema: z.ZodTypeAny): ObjectSchema {
  const out = zodToJsonSchema(schema, { target: 'openApi3', $refStrategy: 'none' }) as ObjectSchema;
  delete out.$schema;
  return out;
}

function pathParams(path: string): string[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
}

function operation(e: Endpoint): Json {
  const params = pathParams(e.path);
  const full = jsonSchema(e.input);
  const props: Record<string, Json> = full.properties ?? {};
  const required = new Set<string>(full.required ?? []);
  const hasBody = e.method === 'POST' || e.method === 'PATCH' || e.method === 'DELETE';

  const parameters: Json[] = params.map((name) => ({ name, in: 'path', required: true, schema: props[name] ?? { type: 'string' } }));
  if (e.workspace !== false) {
    parameters.push({ name: 'X-Workspace-Id', in: 'header', required: false, schema: { type: 'string', format: 'uuid' }, description: 'Target workspace. Optional when the credential reaches exactly one workspace.' });
  }
  if (e.kind !== 'read') {
    parameters.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 255 }, description: 'Retry safely: a repeat with the same key and body within 24 hours returns the first response.' });
  }

  let requestBody: Json | undefined;
  const rest = Object.fromEntries(Object.entries(props).filter(([k]) => !params.includes(k)));
  if (hasBody && Object.keys(rest).length) {
    requestBody = {
      required: [...required].some((k) => !params.includes(k)),
      content: { 'application/json': { schema: { type: 'object', properties: rest, required: [...required].filter((k) => !params.includes(k)) } } },
    };
  } else {
    for (const [name, schema] of Object.entries(rest)) {
      parameters.push({ name, in: 'query', required: required.has(name), schema, ...(typeof schema.description === 'string' ? { description: schema.description } : {}) });
    }
  }

  const ok = String(e.status ?? 200);
  return {
    operationId: e.id,
    summary: e.summary,
    ...(e.description ? { description: e.description } : {}),
    tags: [e.tag],
    ...(e.deprecated ? { deprecated: true } : {}),
    ...(e.scope ? { security: [{ bearer: [e.scope] }] } : {}),
    parameters,
    ...(requestBody ? { requestBody } : {}),
    responses: {
      [ok]: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } } },
      default: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
    },
    'x-orchly-kind': e.kind,
    'x-orchly-rate-limit-cost': defaultCost(e),
    ...(e.feature ? { 'x-orchly-plan-feature': e.feature } : {}),
    ...(e.credits ? { 'x-orchly-spends-credits': true } : {}),
  };
}

let cached: Json | null = null;

export function openApiDocument(): Json {
  if (cached) return cached;
  const paths: Json = {};
  for (const e of endpoints()) {
    const p = `/v1${e.path}`;
    paths[p] = { ...(paths[p] ?? {}), [e.method.toLowerCase()]: operation(e) };
  }
  cached = {
    openapi: '3.1.0',
    info: {
      title: 'Orchly API',
      version: '1.0.0',
      description:
        'AI search visibility, organic search, site health, content and agents. Authenticate with an API key (Settings > API) or an OAuth token as `Authorization: Bearer ...`; ' +
        'pick the workspace with `X-Workspace-Id`. Responses are `{ data, meta? }`; errors are `{ error: { code, message, details?, request_id } }`. ' +
        'Rate limits are per organization and shown in RateLimit-* headers; writes accept Idempotency-Key.',
    },
    // A self-hosted install serves the API under the app (<origin>/api/v1); the relative URL resolves
    // against wherever this document was fetched from.
    servers: [{ url: isCloud ? 'https://api.orchly.ai' : '/api' }],
    tags: [...new Set(endpoints().map((e) => e.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: `Scopes: ${API_SCOPES.map((s) => `${s} (${SCOPE_LABELS[s]})`).join('; ')}.`,
        },
      },
      schemas: {
        Success: {
          type: 'object',
          properties: {
            data: {},
            meta: { type: 'object', properties: { has_more: { type: 'boolean' }, next_cursor: { type: ['string', 'null'] } } },
          },
          required: ['data'],
        },
        Error: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', enum: Object.keys(ERROR_STATUS) },
                message: { type: 'string' },
                details: {},
                request_id: { type: 'string' },
                docs: { type: 'string' },
              },
              required: ['code', 'message', 'request_id'],
            },
          },
          required: ['error'],
        },
      },
    },
    security: [{ bearer: [] }],
  };
  return cached;
}
