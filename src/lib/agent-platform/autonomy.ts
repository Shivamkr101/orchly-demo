/**
 * Which tool calls wait for a person's approval: one policy for chat and runs, enforced by the AI SDK
 * (`toolApproval`, buildToolSet). A call needing approval is not executed; a refusal is answered as
 * denied with the reason and the model carries on. Chat shows a card; a run pauses durably until
 * someone answers from the board or Slack, then continues the same conversation.
 */
import type { AgentTool, ToolContext } from './types';
import type { OpRisk } from '@/lib/ops/types';

/**
 * A tool's risk: declared, else derived. A read is a read; an ungated act tool writes something
 * internal (a draft, an asset); a gated act tool without a declared risk is treated as leaving the
 * workspace, the safe assumption for anything nobody classified.
 */
export function riskOf(t: AgentTool): OpRisk {
  if (t.risk) return t.risk;
  if (t.kind === 'read') return 'read';
  return t.gated === false ? 'internal' : 'outbound';
}

/**
 * What happens to one call before it runs.
 *
 *   run    it runs
 *   ask    it waits for a person (a card in chat, a parked run in the background)
 *   refuse it does not run; the model reads `reason` as the tool's result and carries on
 */
export type ApprovalDecision =
  | { type: 'run' }
  | { type: 'ask' }
  | { type: 'refuse'; reason: string };

/** What a background run reads when it tries to delete something. */
export const UNATTENDED_DESTRUCTIVE_REFUSAL =
  'Not done: deleting or removing things is never done in a background run, where nobody reviews the ' +
  'change before it happens. Do not retry. If something should be removed, say what and why in your ' +
  'summary so a person can do it.';

/**
 * The policy, one call at a time.
 *
 * Chat, where someone is present: deletes and anything that leaves the workspace always ask;
 * anything that spends money or quota asks unless the workspace turned on auto-approve; reads,
 * drafts, assets and ordinary free workspace changes never ask. Asking about free, reversible
 * changes trains people to approve without reading, which is the last habit you want when the card
 * is a real one. See ops/types.ts OpRisk.
 *
 * A run, where nobody is watching (a schedule, a webhook, a board item, a recurring job):
 *  - deletes and removals never run. A run reads third-party pages and webhook payloads, and text
 *    written to steer an AI can arrive in either; a delete done on that basis is not recoverable,
 *    and nobody would see it happen. The model is told why and carries on.
 *  - everything else runs. Setting the agent up (its tools, apps, Slack channel, trigger) is the
 *    consent to act; asking again on every run trains people to approve without reading. Limits do
 *    the protecting instead: a per-run cap on outbound tools (`perRun`), the agent's fixed Slack
 *    channel, spend limits, and fenced third-party content. Where a person wants to look first is
 *    the agent's own review points (run/orchestrate.ts, request_review), never a tool category.
 *
 * On both surfaces a tool can name calls that always wait for a person (`alwaysAsk`): apply_page_fix
 * changing robots or canonical can take a page out of search.
 *
 * Client-resolved tools (ask_user, apply_fix) carry their own answer UI and never ask here.
 */
export function approvalFor(
  t: AgentTool,
  ctx: Pick<ToolContext, 'surface' | 'autoApproveWrites'>,
  input?: unknown,
): ApprovalDecision {
  if (t.clientResolved) return { type: 'run' };
  const risk = (input !== undefined && t.riskFor?.(input as never)) || riskOf(t);
  /*
   * A person's own choice for an integration's tool (types.ts permission) decides, on both surfaces.
   * The one thing it cannot do is let a background run delete: nobody would see it happen.
   */
  if (t.permission) {
    if (ctx.surface !== 'chat' && risk === 'destructive') return { type: 'refuse', reason: UNATTENDED_DESTRUCTIVE_REFUSAL };
    return t.permission === 'ask' ? { type: 'ask' } : { type: 'run' };
  }
  if (t.kind === 'read') return { type: 'run' };
  if (risk === 'read') return { type: 'run' };
  if (ctx.surface === 'chat') {
    if (risk === 'destructive' || risk === 'outbound') return { type: 'ask' };
    if (risk === 'spend') return ctx.autoApproveWrites ? { type: 'run' } : { type: 'ask' };
    return input !== undefined && t.alwaysAsk?.(input) ? { type: 'ask' } : { type: 'run' };
  }
  if (risk === 'destructive') return { type: 'refuse', reason: UNATTENDED_DESTRUCTIVE_REFUSAL };
  return input !== undefined && t.alwaysAsk?.(input) ? { type: 'ask' } : { type: 'run' };
}

/**
 * Whether this call waits for a person, before its input is known. A refused call does not wait:
 * it never runs at all (see approvalFor).
 */
export function needsApproval(
  t: AgentTool,
  ctx: Pick<ToolContext, 'surface' | 'autoApproveWrites'>,
): boolean {
  return approvalFor(t, ctx).type === 'ask';
}
