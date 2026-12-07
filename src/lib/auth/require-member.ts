/**
 * For a route handler: the caller's workspace, or the response to send instead
 * (`if (ws instanceof NextResponse) return ws`). A missing workspace and one the caller does not belong
 * to both answer 403, so a request cannot probe which ids exist. Members are admins or editors;
 * `admin` narrows to admins.
 */
import { NextResponse } from 'next/server';
import { getWorkspaceContext, type WorkspaceContext, type WorkspaceRef } from '@/lib/workspace-context';

export async function requireMember(ref: WorkspaceRef, opts: { admin?: boolean } = {}): Promise<WorkspaceContext | NextResponse> {
  const ctx = await getWorkspaceContext(ref);
  if ('error' in ctx) {
    const status = ctx.status === 404 ? 403 : ctx.status;
    return NextResponse.json({ error: status === 403 ? 'Forbidden' : ctx.error }, { status });
  }
  if (opts.admin && ctx.role !== 'admin') {
    return NextResponse.json({ error: 'Only workspace admins can do this.' }, { status: 403 });
  }
  return ctx;
}
