import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { opTool } from '../from-op';
import { OpError } from '@/lib/ops/types';
import { PropertyValueError } from '@/lib/grids/schema';
import { SchemaError } from '@/lib/grids/properties';

vi.mock('@/lib/supabase/lazy-admin', () => ({ getSupabaseAdmin: () => ({}) }));

const ctx = { workspaceId: 'w', userId: 'u', surface: 'chat', runId: null } as any;

const toolThatThrows = (e: unknown) =>
  opTool({
    name: 'throwing_op',
    title: 'Throwing op',
    risk: 'write',
    description: 'test',
    input: z.object({}),
    execute: async () => { throw e; },
  } as any);

/**
 * An error about the INPUT has to come back as a tool result, not as an exception.
 *
 * An exception here does not reach the model at all: it escapes to the stream's onError and prints
 * "Something went wrong mid-answer" in red at the person, mid-turn, while the model gets nothing it
 * can act on. That is exactly what happened to a row written with status "To Do" on thread
 * 898b75c2, and it cost 91 of that turn's 188 credits.
 */
describe('opTool error translation', () => {
  it('returns an OpError as a readable failure', async () => {
    const r = await toolThatThrows(new OpError('not_found', 'No table called "x".')).execute({}, ctx);
    expect(r).toEqual({ ok: false, error: 'No table called "x".', code: 'not_found' });
  });

  it('returns a PropertyValueError as a readable failure (the production case)', async () => {
    const r = await toolThatThrows(new PropertyValueError('status', '"To Do" is not one of todo, doing, done')).execute({}, ctx);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('is not one of');
  });

  it('returns a SchemaError as a readable failure', async () => {
    const r = await toolThatThrows(new SchemaError('a column named "URL" already exists')).execute({}, ctx);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('already exists');
  });

  it('still throws anything that is ours to fix, not the model\'s', async () => {
    await expect(toolThatThrows(new TypeError('cannot read properties of undefined')).execute({}, ctx)).rejects.toThrow(TypeError);
  });
});
