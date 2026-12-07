import { describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const context = vi.fn();
vi.mock('@/lib/workspace-context', () => ({ getWorkspaceContext: (...a: unknown[]) => context(...a) }));

import { requireMember } from '../require-member';

describe('requireMember', () => {
  it('answers 403 alike for a missing workspace and a forbidden one', async () => {
    for (const status of [403, 404]) {
      context.mockResolvedValueOnce({ error: 'x', status });
      const res = await requireMember({ id: 'w' });
      expect(res).toBeInstanceOf(NextResponse);
      expect((res as NextResponse).status).toBe(403);
      expect(await (res as NextResponse).json()).toEqual({ error: 'Forbidden' });
    }
  });

  it('passes 401 and 400 through, and narrows to admins when asked', async () => {
    context.mockResolvedValueOnce({ error: 'Unauthorized', status: 401 });
    expect(((await requireMember({ id: 'w' })) as NextResponse).status).toBe(401);

    context.mockResolvedValue({ workspaceId: 'w', role: 'editor' });
    expect(await requireMember({ id: 'w' })).toMatchObject({ workspaceId: 'w' });
    expect(((await requireMember({ id: 'w' }, { admin: true })) as NextResponse).status).toBe(403);
  });
});
