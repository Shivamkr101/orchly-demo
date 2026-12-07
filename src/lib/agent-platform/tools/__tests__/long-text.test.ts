import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineOp } from '@/lib/ops/define';
import { opTool } from '../from-op';
import { executeAgentTool } from '../define';

// The operation context makes a Supabase client; nothing here talks to it.
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

/*
 * Every reply cuts a single text field at 4,000 characters. An operation that already sizes its own
 * text to one reply (a document by section, a file a page at a time) says so, and keeps it whole:
 * cut, a document's sections went missing and a file's next_offset skipped what was cut.
 */
const text = 'x'.repeat(10_000);
const op = (longText: boolean) => defineOp({
  name: longText ? 'reads_long' : 'reads_short', title: 't', description: 'd', risk: 'read', access: 'core',
  ...(longText ? { longText: true } : {}),
  input: z.object({}),
  execute: async () => ({ text }),
});

describe('long text', () => {
  it('keeps the text of an operation that sized it to one reply', async () => {
    const r = await executeAgentTool(opTool(op(true)), { workspaceId: 'w' }, {});
    expect((r.data as { text: string }).text.length).toBe(10_000);
    expect(r.longText).toBeUndefined();
  });

  it('still cuts a field of any other tool at 4,000 characters', async () => {
    const r = await executeAgentTool(opTool(op(false)), { workspaceId: 'w' }, {});
    expect((r.data as { text: string }).text.length).toBeLessThan(4_100);
  });
});
