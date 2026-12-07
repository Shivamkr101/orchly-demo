/**
 * Operations: one definition per thing a person can do in the workspace, so the rules exist once.
 * The app route, the public API, MCP and the agent all call it: the rules (plan limits,
 * entitlements, mirroring, jobs to wake) live in `execute`, and each door adds only what is its own
 * (auth, request shape, rendering). Copies per door drift apart.
 */
import type { z } from 'zod';
import type { AccessKey } from './access';
import type { UsageFeature } from '@/lib/services/usage-features';
import type { Db } from '@/lib/supabase/db';

/**
 * What running the operation does to the world. Decides whether a person approves it first.
 *
 *   read         reads only
 *   internal     writes a draft or asset nobody else sees yet (a document draft, an image)
 *   write        adds or edits something in the workspace, free and reversible (create a
 *                collection, create a skill, write to Brand Brain)
 *   spend        commits money or a metered quota, now or on a schedule (add prompts, add
 *                competitors, run an enrichment column, start a board's agents)
 *   destructive  removes something or overwrites it (delete prompts, remove a competitor)
 *   outbound     leaves the workspace (publish, post to Slack, change the live site)
 *
 * `write` and `spend` are separate tiers. A person can make as many collections, skills and
 * documents as they like without asking anyone, so an approval card in front of one is ceremony: it
 * teaches people to click Approve without reading, which is exactly what you do not want them doing
 * when the card is a real one.
 *
 * The line is not "does it write" but "does it cost something or is it hard to undo". Everything
 * below `spend` runs on its own; `spend` and worse still ask.
 */
export type OpRisk = 'read' | 'internal' | 'write' | 'spend' | 'destructive' | 'outbound';

export interface OpContext {
  /** Admin or RLS client. The caller has already established that `userId` may act on `workspaceId`. */
  db: Db;
  workspaceId: string;
  userId?: string | null;
  /** Who saved answers belong to (lib/results types.ts). Unset where nothing is saved. */
  principal?: string;
  /** Which door called, for the audit trail and for the few rules that differ by door. */
  surface: 'app' | 'api' | 'agent';
  /**
   * Files attached to the conversation's latest message, already extracted to text (agent only).
   * Lets an operation take "the PDF I just attached" without the model re-sending its contents.
   */
  attachments?: { name: string; mime?: string; text?: string }[];
  /** The conversation this call came from (agent chat only), so what it saved can point back to it. */
  threadId?: string | null;
  /**
   * The agent run or chat making the call (agent only): what it creates is traced to it, and a
   * background run that starts other runs is limited in depth.
   */
  run?: { id: string; agentId?: string | null; background: boolean };
}

/** What the person sees before approving: a sentence, the items affected, and anything to know. */
export interface OpPreview {
  summary: string;
  items?: { label: string; detail?: string }[];
  warnings?: string[];
}

/**
 * Why an operation refused or failed. Every surface maps these the same way (REST status, MCP
 * isError result, the agent's tool result), so a caller can tell its own mistake from ours:
 *   validation_error, not_found, conflict, forbidden, limit_reached   the request: fix and resend
 *   needs_connection   the data comes from an integration this workspace has not connected
 *   quota_exceeded     a daily allowance is used up; resets at the time the message names
 *   unavailable        a dependency is down: retry shortly, never the caller's fault
 *   upstream_timeout   a dependency took too long: retry, or ask for less
 */
export type OpErrorCode =
  | 'validation_error' | 'not_found' | 'limit_reached' | 'conflict' | 'forbidden'
  | 'needs_connection' | 'quota_exceeded' | 'unavailable' | 'upstream_timeout';

export class OpError extends Error {
  /**
   * @param fix  What to do about it, in one sentence the model or a developer can act on
   *             ("Narrow to 90 days", "Pass next_cursor unchanged").
   */
  constructor(public code: OpErrorCode, message: string, public details?: unknown, public fix?: string) {
    super(message);
    this.name = 'OpError';
  }
}

/** A vendor meter. `units` reads the operation's own input and output, on every surface. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default is what a registry of every input type holds; each tool is checked where it is defined
export interface OpMeter<I = any> {
  feature: UsageFeature;
  /** 'web-data' is whichever web data provider the install uses (lib/web-data/vendor.ts). */
  vendor: 'web-data' | 'dataforseo' | 'brightdata' | 'snov';
  unitKind: string;
  units?: (input: I, output: unknown) => number;
}

export const metersOf = <I>(m: OpMeter<I> | OpMeter<I>[] | undefined): OpMeter<I>[] => (!m ? [] : Array.isArray(m) ? m : [m]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default is what a registry of every input type holds; each operation is checked where it is defined
export interface OpDef<I = any, O = any> {
  /** verb_noun, the name the agent calls and searches for (engine/domains.ts). */
  name: string;
  /** What a person calls it: "Add prompts". */
  title: string;
  /** For the model: when to use it, what it returns, what to do next. */
  description: string;
  risk: OpRisk;
  /**
   * The one access key that allows it (ops/access.ts). A grant without the key never sees the
   * operation, on any surface.
   */
  access: AccessKey;
  /*
   * The PARSED input type. Third parameter left open so a schema may transform: create_schedule
   * accepts a schedule as an object or as the phrase a person actually said, and normalises to the
   * object. `z.ZodType<I>` alone pins input and output to the same type and rejects any such schema.
   */
  input: z.ZodType<I, z.ZodTypeDef, unknown>;
  /** What will happen, computed without doing it. Shown on the approval card. */
  preview?: (input: I, ctx: OpContext) => Promise<OpPreview>;
  execute: (input: I, ctx: OpContext) => Promise<O>;
  /**
   * What the operation costs us at a paid vendor, recorded per successful call by the agent adapter
   * (same shape as a tool's meter, agent-platform/types.ts ToolMeter).
   */
  meter?: OpMeter<I> | OpMeter<I>[];
  /** The integration it reads from (an integration provider id), so a missing one becomes a connect card. */
  connection?: string;
  /**
   * The answer carries text third parties wrote (a fetched page, an AI answer). It is marked where a
   * model reads it (agent-platform/tools/define.ts), because a page can be written to give an AI orders.
   */
  thirdPartyContent?: boolean;
  /**
   * The answer is text the operation already sized to fit one reply (a document by section, a file a
   * page at a time). The reply cap then leaves its fields whole instead of cutting each at 4,000
   * characters, which cut a document's sections and made a file's next_offset skip text.
   */
  longText?: boolean;
  /** Rate-limit units per call on the API and MCP, for calls that fetch or embed. Default 1 read, 2 change. */
  cost?: number;
  /** Credits a call needs available before it starts, on the API and MCP (pipeline.ts checks them). */
  credits?: { feature: UsageFeature; estimate: number };
  /** The page where the result lives, workspace-relative ("/ai-visibility/prompts"). */
  page?: string | ((output: O) => string | null);
}
