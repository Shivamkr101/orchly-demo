import { describe, it, expect } from 'vitest';
import { capToolResult } from '../tool-output';

describe('capToolResult', () => {
  it('leaves a small result untouched, with no truncation report', () => {
    const r = { ok: true, data: { rows: [{ a: 1 }, { a: 2 }] } };
    const out = capToolResult(r);
    expect(out).toEqual(r);
    expect((out as any).truncated).toBeUndefined();
  });

  it('never touches ok or error', () => {
    const out = capToolResult({ ok: false, error: 'boom' });
    expect(out.ok).toBe(false);
    expect(out.error).toBe('boom');
  });

  it('caps long row sets and says so', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ i }));
    const out = capToolResult({ ok: true, data: { rows } }, { maxRows: 200 });
    expect((out.data as any).rows).toHaveLength(200);
    expect(out.truncated?.notes.join(' ')).toContain('5,000');
  });

  it('cuts an oversized string field and marks it', () => {
    const out = capToolResult(
      { ok: true, data: { markdown: 'x'.repeat(50_000) } },
      { maxFieldChars: 1_000 },
    );
    expect((out.data as any).markdown.length).toBeLessThan(1_100);
    expect((out.data as any).markdown).toContain('[truncated]');
    expect(out.truncated).toBeDefined();
  });

  it('shrinks rows further when the envelope is still over the total budget', () => {
    // 200 rows that each pass the field cap but blow the total.
    const rows = Array.from({ length: 200 }, (_, i) => ({ i, blob: 'y'.repeat(500) }));
    const out = capToolResult({ ok: true, data: { rows } }, { maxChars: 20_000, maxRows: 200 });
    expect(JSON.stringify(out.data).length).toBeLessThanOrEqual(20_000);
    expect((out.data as any).rows.length).toBeLessThan(200);
  });

  it('handles a single enormous scalar by cutting it hard', () => {
    const out = capToolResult({ ok: true, data: 'z'.repeat(500_000) }, { maxChars: 10_000 });
    expect(JSON.stringify(out.data).length).toBeLessThanOrEqual(10_000);
  });

  it('survives circular structures instead of throwing inside a tool return', () => {
    const a: any = { name: 'a' };
    a.self = a;
    expect(() => capToolResult({ ok: true, data: a })).not.toThrow();
  });

  it('leaves null data alone', () => {
    const r = { ok: true };
    expect(capToolResult(r)).toBe(r);
  });
});
