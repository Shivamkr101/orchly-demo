// One definition per public endpoint; the REST router, MCP server and OpenAPI document are generated
// from these, so they cannot disagree about a path, parameter, scope or limit. An endpoint declares
// WHAT it is and a handler that calls the same library the app and agents call; everything shared
// (auth, plan, rate limit, credits, idempotency, metering, audit, envelope) lives in pipeline.ts.
// See docs/features/public-api-and-mcp.md.
import { z } from 'zod';
import type { FeatureKey } from '@/lib/entitlements/features';
import type { UsageFeature } from '@/lib/services/usage-features';
import type { Principal } from './auth';
import type { ApiScope } from './scopes';
import type { Db } from '@/lib/supabase/db';

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/**
 * What calling the endpoint does. Decides the default rate-limit cost, whether it is audited, whether
 * Idempotency-Key applies, and the MCP hints a client uses to decide whether to ask the person first.
 *   read         reads only
 *   write        adds or changes something, reversibly
 *   spend        costs credits or a metered quota (research, agent runs, content ideas)
 *   destructive  deletes or overwrites
 */
export type EndpointKind = 'read' | 'write' | 'spend' | 'destructive';

export interface ApiContext {
  /** Service-role client. Tenancy is enforced by filtering on workspaceId in every query. */
  db: Db;
  principal: Principal;
  /** '' only for endpoints that do not take a workspace. */
  workspaceId: string;
  /** The organization being billed and rate limited ('' when a person has no workspace yet). */
  organizationId: string;
  planName: string | null;
  userId: string | null;
  apiKeyId: string | null;
  requestId: string;
  surface: 'rest' | 'mcp';
  /**
   * The raw request parameters as a query string, for the shared analytics helpers that read filters
   * from URLSearchParams (parseDateRange, resolvePromptIds...). Same content as the parsed input.
   */
  params: URLSearchParams;
}

/** A handler may return plain data (sent as `{ data }` with 200) or a Reply to control the rest. */
export interface Reply {
  __reply: true;
  status?: number;
  data?: unknown;
  meta?: Record<string, unknown>;
  headers?: Record<string, string>;
}

export function reply(r: Omit<Reply, '__reply'>): Reply {
  return { __reply: true, ...r };
}

export function isReply(v: unknown): v is Reply {
  return !!v && typeof v === 'object' && (v as Reply).__reply === true;
}

export interface Endpoint<S extends z.AnyZodObject = z.AnyZodObject> {
  /** Stable operationId, camelCase: "listPrompts". Never renamed once published. */
  id: string;
  method: HttpMethod;
  /** Path under /v1 with {params}: "/prompts/{id}". */
  path: string;
  /** Docs section. */
  tag: string;
  summary: string;
  description?: string;
  kind: EndpointKind;
  /** Scope the credential must hold. Omit for endpoints any valid credential may call. */
  scope?: ApiScope;
  /** Plan feature the organization must have. */
  feature?: FeatureKey;
  /** Whether the call targets a workspace (default true). */
  workspace?: boolean;
  /** Rate-limit tokens per call. Defaults: 10 for spend, else 1. */
  cost?: number;
  /** Credits the call may spend; the balance is checked before it runs. */
  credits?: { feature: UsageFeature; estimate: number };
  /** Path params, query and body merged; path params win. Unknown keys are dropped. */
  input: S;
  /** Success status when the handler returns plain data. */
  status?: 200 | 201 | 202;
  /** Still served, with Deprecation / Sunset / Link headers pointing at the replacement. */
  deprecated?: { successor?: string; sunset?: string; note: string };
  handler: (input: z.infer<S>, ctx: ApiContext) => Promise<unknown>;
}

/** Typed at the definition, erased in the registry (a handler's input type is its own business). */
export function endpoint<S extends z.AnyZodObject>(e: Endpoint<S>): Endpoint {
  return e as unknown as Endpoint;
}

export const defaultCost = (e: Endpoint) => e.cost ?? (e.kind === 'spend' ? 10 : 1);

/* Schema helpers for query-string input                                                            */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD date. */
const date = () => z.string().regex(DATE, 'must be YYYY-MM-DD');

/** An integer given as a string in a query string, clamped to [min, max]. */
export const int = (min: number, max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v), z.number().int())
    .transform((n) => Math.min(max, Math.max(min, n)));

export const uuid = () => z.string().uuid();

/** The analytics filters most read endpoints share. */
export const dateRange = {
  start_date: date().optional().describe('Start of the period, YYYY-MM-DD. Defaults to 27 days before end_date.'),
  end_date: date().optional().describe('End of the period, YYYY-MM-DD. Defaults to today.'),
};

export const aiFilters = {
  platform: z.string().optional().describe('Answer engine id(s), comma-separated, from GET /v1/platforms.'),
  topic_id: z.string().optional().describe('Topic id(s), comma-separated.'),
  country: z.string().optional().describe('Country code(s), comma-separated.'),
  tag_id: z.string().optional().describe('Only prompts with any of these tag ids (comma-separated).'),
  branding: z.string().optional().describe('Only prompts labelled branded or non_branded (comma-separated).'),
  intent: z.string().optional().describe('Only prompts with this intent: informational, commercial, transactional (comma-separated).'),
};
