import type { OpContext, OpDef } from './types';
import { OpError } from './types';

/** Identity helper so an operation's input and output types are inferred. */
export function defineOp<I, O>(op: OpDef<I, O>): OpDef<I, O> {
  return op;
}

/**
 * Validate and run an operation. Every door calls this rather than `op.execute` directly, so input
 * validation is never skipped by one of them.
 */
export async function runOp<I, O>(op: OpDef<I, O>, raw: unknown, ctx: OpContext): Promise<O> {
  const parsed = op.input.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new OpError('validation_error', `${first?.path?.join('.') || 'input'}: ${first?.message ?? 'invalid'}`, parsed.error.issues);
  }
  return op.execute(parsed.data, ctx);
}

/** Validate and preview. Operations without a preview get one built from their title and input. */
export async function previewOp<I, O>(op: OpDef<I, O>, raw: unknown, ctx: OpContext) {
  const parsed = op.input.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new OpError('validation_error', `${first?.path?.join('.') || 'input'}: ${first?.message ?? 'invalid'}`);
  }
  if (op.preview) return op.preview(parsed.data, ctx);
  return { summary: op.title };
}

/** Where the result lives, for the result card's link. */
export function opPage<O>(op: OpDef<unknown, O>, output: O): string | null {
  if (!op.page) return null;
  return typeof op.page === 'function' ? op.page(output) : op.page;
}

/** HTTP status for an operation error, shared by app and API routes. */
export function opErrorStatus(e: OpError): number {
  switch (e.code) {
    case 'not_found': return 404;
    case 'forbidden': return 403;
    case 'limit_reached': return 403;
    case 'conflict': return 409;
    case 'needs_connection': return 424;
    case 'quota_exceeded': return 429;
    case 'unavailable': return 503;
    case 'upstream_timeout': return 504;
    default: return 400;
  }
}
