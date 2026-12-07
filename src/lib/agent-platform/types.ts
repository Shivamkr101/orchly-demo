import type { UsageFeature } from '@/lib/services/usage-features';
/**
 * Agent Platform — core types.
 *
 * Types for the action layer: agent, skills and mission control.
 */
import type { Schema } from 'ai';
import { z } from 'zod';
import type { TurnResults } from './core/turn-results';
import type { OpRisk, OpPreview } from '@/lib/ops/types';
import type { Grant } from '@/lib/ops/access';

type ToolKind = 'read' | 'act';
export type AutonomyMode = 'approve' | 'auto';

/** Per-run context handed to every tool's execute(). */
export interface ToolContext {
  workspaceId: string;
  /** The person this work is for: the chat user, or whoever started the run. Audit trail for act tools. */
  userId?: string | null;
  runId?: string;
  /** Chat only: the assistant message this turn writes, so usage can be summed per answer. */
  messageId?: string;
  taskId?: string;
  /** The board item (Content table record) a background run is working on. */
  recordId?: string;
  agentId?: string;
  /**
   * The document the session is currently working on, if any. When set,
   * save_document UPDATES this document in place instead of creating a new one —
   * so a follow-up "rewrite the intro" edits the existing draft, not a new doc.
   */
  documentId?: string;
  /**
   * Markdown of the open document, as shown to the model this turn. `propose_edit` validates
   * each anchor against it so an anchor the editor could never place is rejected while the model
   * can still fix it, rather than surfacing to the user as "Couldn't place N changes".
   */
  documentMarkdown?: string;
  /** Skills this agent is allowed to load; when set, load_skill enforces it. */
  allowedSkills?: string[];
  /** The agent's configured Slack channel (from its Apps settings); send_slack_message defaults to it. */
  slackChannel?: string;
  /** Emit a run event for live Mission Control (no-op outside a run). */
  emit?: (type: string, payload: Record<string, unknown>) => Promise<void> | void;
  logger?: (msg: string, data?: unknown) => void;
  /**
   * Where this call sits in a retryable unit of work, e.g. `run:<id>:turn:3`.
   *
   * Set ONLY by the run loop, and it is what makes ACT tools idempotent. An Inngest step is retried
   * whole, so a turn that published an article and then failed on a later line republishes it on
   * the retry. Keying the side effect on (scope, tool, input) lets the second attempt replay the
   * first result instead of repeating the act. See core/idempotency.ts.
   *
   * Chat leaves this unset on purpose: nothing retries a chat turn automatically, so a second
   * identical request is a real second request that the person chose to make.
   */
  dedupeScope?: string;
  /**
   * What this turn has already fetched, so a display tool can point at it instead of making the
   * model retype rows it has already been given. Populated by executeAgentTool. See
   * core/turn-results.ts for why this exists (charts were used in 3% of analytics answers).
   */
  results?: TurnResults;
  /**
   * Where this call runs. In chat a person is present, so a tool whose risk needs approval renders
   * an approval card; a run waits for an answer from Mission Control (autonomy.ts, needsApproval).
   */
  surface?: 'chat' | 'run';
  /**
   * The workspace chose to let the agent make ordinary workspace changes (risk 'write') without an
   * approval card. Deletes and anything that leaves the workspace still ask.
   */
  autoApproveWrites?: boolean;
  /** Files attached to the latest chat message, as extracted text (operations can take one by name). */
  attachments?: { name: string; mime?: string; text?: string }[];
  /**
   * Set when the call comes from outside an agent: the public API or an MCP client. That door
   * audits the call itself (api_audit_log, with the credential), so the agent audit row is skipped.
   */
  origin?: 'api' | 'mcp';
  /**
   * Who saved answers belong to (lib/results types.ts): key:<id> or user:<id> for the API and MCP.
   * Unset in the app, where they belong to the conversation or run (thread:<runId>).
   */
  principal?: string;
  /** What this caller may use (ops/access.ts). Unset means everything its tools were built with. */
  grant?: Grant;
}

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  /** An operation's error code (OpErrorCode) when it refused, so the API can answer with the right status. */
  code?: string;
  /** This answer carries third-party text, for a tool whose other answers do not (a shared tool's variant). */
  thirdPartyContent?: boolean;
  /** Its text fields are sized by the tool to fit one reply, so the cap keeps them whole (OpDef.longText). */
  longText?: boolean;
}

/**
 * A tool the agent can call.
 *  - `read` tools are never gated (free data access).
 *  - `act` tools have side effects and are gated by the autonomy dial.
 */
/**
 * One billable unit kind a tool consumes.
 *
 * An array, because a single tool call can spend two different currencies at the same vendor:
 * `build_content_brief` runs one web search AND scrapes up to six competitor pages, and those
 * are billed separately. Collapsing them into one number would misprice whichever is dearer.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default is what a registry of every input type holds; each tool is checked where it is defined
interface ToolMeter<I = any> {
  feature: UsageFeature;
  /** 'web-data' is whichever web data provider the install uses (lib/web-data/vendor.ts). */
  vendor: 'web-data' | 'dataforseo' | 'brightdata' | 'snov';
  unitKind: string;
  /** Billable units for one call. Defaults to 1. Reads the result so a fan-out counts honestly. */
  units?: (input: I, result: unknown) => number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default is what a registry of every input type holds; each tool is checked where it is defined
export interface AgentTool<I = any> {
  key: string;
  kind: ToolKind;
  /**
   * What this tool costs us, when it calls a paid third party.
   *
   * Declared here rather than logged inside each tool's execute, so metering happens once in
   * `toAiSdkTool` instead of being copy-pasted into twenty files and forgotten in the twenty-first.
   * A tool with no `meter` is not metered, which is correct for the ones that only read our own
   * database.
   *
   * `units` counts what the vendor actually bills for — a search that returns 10 results is still
   * one billable search, but a brief that scrapes six competitors is six billable scrapes. Getting
   * this right matters more than the rate: volume is a fact we can capture perfectly today, and a
   * rate can be applied to it retroactively once the invoice confirms one.
   */
  meter?: ToolMeter<I> | ToolMeter<I>[];
  /** Core platform tools are always available to every agent and hidden from the builder. */
  core?: boolean;
  /**
   * Needs a human on the other end. Excluded from autonomous runs, where nobody can answer:
   * such a tool tells the model to stop and wait, so a scheduled run would stall having
   * produced nothing. In a run the agent should state an assumption and continue instead.
   */
  interactive?: boolean;
  /**
   * The CLIENT produces this tool's result, not the server.
   *
   * Such a tool is handed to the model with no `execute`, which is how the AI SDK is told to emit
   * the call and then STOP. The stream ends with the call outstanding, the UI collects whatever the
   * human has to supply, and `addToolOutput` resumes the conversation with the result attached to
   * that same call.
   *
   * This is the only thing that actually makes a question blocking. Telling the model in prose to
   * "stop and wait" does not work: the tool returns, so from the model's point of view the step
   * succeeded and there is nothing to wait for. It would ask, answer itself, and finish the whole
   * task before the person had read the question.
   */
  clientResolved?: boolean;
  /**
   * Skip the output cap for a tool whose result MUST arrive whole.
   *
   * Almost nothing needs this. A tool that returns a document the user is about to edit, or a spec
   * the UI renders verbatim, is a legitimate case; a tool that returns a thousand rows because it
   * always has is not. Default is capped, so the exception has to be argued for.
   */
  uncapped?: boolean;
  /**
   * The result carries text written by third parties (search results, scraped pages). It is marked
   * as such where the model reads it (executeAgentTool), next to the text itself, because a page
   * can be written to give an AI orders and the system prompt's rule is far from the content.
   */
  thirdPartyContent?: boolean;
  /**
   * Set false to skip the autonomy gate on an `act` tool whose side effect is
   * purely internal (e.g. saving a draft document) — it runs without approval
   * even when the task autonomy is `approve`. Defaults to gated.
   */
  gated?: boolean;
  /**
   * What running the tool does to the world (lib/ops/types.ts). Decides, in chat, whether the person
   * approves it first. Defaults from `kind` and `gated` when omitted; see riskOf in autonomy.ts.
   */
  risk?: OpRisk;
  /**
   * The risk of one call, for a tool whose calls differ (a shared tool: adding prompts spends,
   * deleting them is destructive). `risk` is then the worst of them, for the tool as a whole.
   */
  riskFor?: (input: I) => OpRisk;
  /** The access key that allows it, for a tool made from an operation (its OpDef.access). */
  access?: string;
  /** Its text fields are sized to fit one reply (OpDef.longText). */
  longText?: boolean;
  /**
   * Calls that always wait for a person, on every surface and whatever the autonomy dial says
   * (autonomy.ts approvalFor). For the few inputs whose damage is out of proportion to the tool's
   * usual risk: apply_page_fix setting robots or canonical can drop a page from search.
   */
  alwaysAsk?: (input: I) => boolean;
  /**
   * The integration this tool calls (an integration provider id), or a function of its input
   * when it depends on the call (publish to whichever CMS). A failure that is a missing or expired
   * connection then carries `needs_connection`, and the chat offers to connect it in place.
   */
  connection?: string | ((input: I) => string | null);
  /**
   * At most this many calls in one background run. Setting up the agent is the consent to act, so a
   * run does not ask before posting to Slack or starting another agent; this cap is what stops a
   * looping or steered run from doing it fifty times.
   */
  perRun?: number;
  /**
   * What the person chose for this tool (integrations/permissions.ts): 'allow' runs it without a
   * card, 'ask' always waits for them, in chat and in background runs. Set at session time on an
   * integration's tools from the agent's and the connection's choices; 'off' tools are never given.
   * Absent on every other tool, which follow the risk policy alone (autonomy.ts approvalFor).
   */
  permission?: 'allow' | 'ask';
  /** A short human title for approval cards and activity ("Add prompts"). Defaults to the key, prettified. */
  title?: string;
  /**
   * What the call will do, computed WITHOUT doing it. Rendered on the approval card, so the person
   * approves the actual effect (which topic, how many duplicates, which channel), not a JSON blob.
   * Tools without one get a card built from their input.
   */
  preview?: (input: I, ctx: ToolContext) => Promise<OpPreview>;
  description: string;
  /**
   * Zod for every registry tool. A connected integration's tool carries the JSON Schema its server
   * published (the AI SDK's `jsonSchema`), which only the model SDK validates against.
   */
  inputSchema: z.ZodType<I> | Schema<I>;
  execute: (input: I, ctx: ToolContext) => Promise<ToolResult>;
}

/** A tool whose input is zod, as every registry tool's is. */
export type RegistryTool = AgentTool & { inputSchema: z.ZodTypeAny };

/**
 * A call's input parsed with the tool's zod schema. Null for an integration's tool, whose JSON
 * Schema this code does not parse.
 */
export function parseToolInput<I>(tool: AgentTool<I>, input: unknown): z.SafeParseReturnType<unknown, I> | null {
  return tool.inputSchema instanceof z.ZodType ? tool.inputSchema.safeParse(input) : null;
}
