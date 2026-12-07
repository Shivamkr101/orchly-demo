/**
 * An operation (lib/ops) as an agent tool, so the agent calls the same operation the app's route does,
 * with the same rules. This only translates: risk becomes approval (card in chat, gate in runs),
 * preview becomes the card, errors become results the model can correct, and the page becomes the link.
 */
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { runOp, previewOp, opPage } from '@/lib/ops/define';
import { OpError, metersOf, type OpDef, type OpContext } from '@/lib/ops/types';
import { PropertyValueError } from '@/lib/grids/schema';
import { SchemaError } from '@/lib/grids/properties';
import type { RegistryTool, ToolContext } from '../types';

/**
 * Errors that describe the INPUT rather than a broken system, so the model can fix them itself.
 *
 * The table layer under an operation throws its own types besides OpError. Rethrown, they escape to
 * the stream's onError and show "Something went wrong mid-answer" mid-turn, and the model learns
 * nothing it can act on: a row written with status "To Do" instead of "todo" once cost 91 of a turn's
 * 188 credits re-typing a 4.5k-character payload.
 */
const isInputError = (e: unknown): e is Error =>
  e instanceof OpError || e instanceof PropertyValueError || e instanceof SchemaError;

/** Who owns what a call saves: the API key or MCP user, else this conversation or run. */
export const principalOf = (ctx: ToolContext): string | undefined =>
  ctx.principal ?? (ctx.runId ? `thread:${ctx.runId}` : undefined);

export const opCtx = (ctx: ToolContext): OpContext => ({
  db: getSupabaseAdmin(),
  workspaceId: ctx.workspaceId,
  userId: ctx.userId ?? null,
  surface: 'agent',
  attachments: ctx.attachments,
  // In chat the run id is the thread id; a background run has no conversation to point back to.
  threadId: ctx.surface === 'chat' ? ctx.runId ?? null : null,
  principal: principalOf(ctx),
  ...(ctx.runId ? { run: { id: ctx.runId, agentId: ctx.agentId ?? null, background: ctx.surface === 'run' } } : {}),
});

/**
 * An operation's refusal as a tool result the model can act on, or null for an error that is ours.
 * Outages and timeouts are answers too: the model should say so and move on, not see a crash.
 */
export function opFailure(e: unknown): { ok: false; error: string; code?: string } | null {
  if (!isInputError(e)) return null;
  const op = e instanceof OpError ? e : null;
  return { ok: false, error: op?.fix ? `${e.message} ${op.fix}` : e.message, ...(op ? { code: op.code } : {}) };
}

export function opTool(op: OpDef): RegistryTool {
  return {
    key: op.name,
    kind: op.risk === 'read' ? 'read' : 'act',
    risk: op.risk,
    access: op.access,
    ...(op.longText ? { longText: true } : {}),
    title: op.title,
    /*
     * Runs: reads, drafts and free workspace changes never pause; spending, deleting and anything
     * leaving the workspace follows the agent's autonomy.
     *
     * `write` is on the free side deliberately. A background run that stops to ask whether it may
     * create the table it was told to create is a run that finishes hours later, when someone
     * happens to look, which is how a queue of half-finished runs accumulates.
     */
    gated: op.risk === 'read' || op.risk === 'internal' || op.risk === 'write' ? false : undefined,
    description: op.description,
    inputSchema: op.input,
    // A tool meter reads the tool result; an operation's reads its own output, the result's data.
    ...(op.meter ? { meter: metersOf(op.meter).map((m) => ({ ...m, units: (input: unknown, result: unknown) => (m.units ? m.units(input, (result as { data?: unknown } | null)?.data) : 1) })) } : {}),
    preview: (input, ctx) => previewOp(op, input, opCtx(ctx)),
    execute: async (input, ctx) => {
      try {
        const output = await runOp(op, input, opCtx(ctx));
        const page = opPage(op, output);
        return { ok: true, data: { ...(output as object), ...(page ? { page } : {}) } };
      } catch (e) {
        // An error about the input is an answer the model can act on (a limit, an ambiguous name,
        // a value outside a column's options). Anything else is ours and stays an exception.
        const failure = opFailure(e);
        if (failure) return failure;
        throw e;
      }
    },
  };
}
