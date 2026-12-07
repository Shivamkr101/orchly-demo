import { describe, expect, it, vi } from 'vitest';
import type { AgentTool, ToolContext } from '../../types';

vi.mock('@/lib/results/availability', () => ({ savedResultsAvailable: false }));
const save = vi.fn();
vi.mock('@/lib/results/answer', () => ({ saveAnswerRows: save, savedRef: vi.fn() }));

const { keepWholeAnswer } = await import('../large-results');
const { TOOL_MAX_ROWS } = await import('../budget');

describe('keepWholeAnswer without saved results (the Cloudflare build)', () => {
  it('shows what one reply holds, says why, and saves nothing', async () => {
    const rows = Array.from({ length: TOOL_MAX_ROWS + 50 }, (_, i) => ({ n: i }));
    const tool = { key: 'list_records', kind: 'read' } as AgentTool;
    const ctx = { workspaceId: 'ws-1', principal: 'user:u1' } as ToolContext;
    const out = await keepWholeAnswer(tool, ctx, {}, { ok: true, data: { rows, note: 'Newest first.' } });
    const data = out.data as { rows: unknown[]; note: string; saved?: unknown };
    expect(data.rows).toHaveLength(TOOL_MAX_ROWS);
    expect(data.note).toMatch(/^Newest first\. Showing 200 of 250 rows; this install keeps no saved results/);
    expect(data.saved).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
  });
});
