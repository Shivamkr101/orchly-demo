import { describe, expect, it } from 'vitest';
import { decode } from '@toon-format/toon';
import { encodeForModel } from '../model-output';

const rows = Array.from({ length: 30 }, (_, i) => ({
  id: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
  text: `prompt number ${i}, with a comma`,
  clicks: i * 10,
  ctr: 0.0005347593582887701 * (i + 1),
  enabled: i % 2 === 0,
  platforms: ['chatgpt', 'gemini'],
  prev: i % 3 ? null : 4,
}));

describe('encodeForModel', () => {
  it('writes a list of records as a table, much shorter than JSON', () => {
    const out = encodeForModel({ ok: true, data: { rows } });
    expect(out).toContain('rows[30]{');
    expect(out.length).toBeLessThan(JSON.stringify({ ok: true, data: { rows } }).length * 0.7);
  });

  it('keeps every value: decoding the table gives back the same rows', () => {
    const back = decode(encodeForModel({ rows })) as { rows: Record<string, unknown>[] };
    expect(back.rows).toHaveLength(30);
    back.rows.forEach((r, i) => {
      expect(r.id).toBe(rows[i].id);
      expect(r.text).toBe(rows[i].text);
      expect(r.clicks).toBe(rows[i].clicks);
      expect(r.enabled).toBe(rows[i].enabled);
      expect(r.prev).toBe(rows[i].prev);
      expect(r.platforms).toBe('chatgpt; gemini');
      // Floating-point noise off, four significant digits kept.
      expect(Math.abs(Number(r.ctr) - rows[i].ctr) / rows[i].ctr).toBeLessThan(0.001);
    });
  });

  it('is identical whatever order the keys arrive in (Postgres jsonb reorders them)', () => {
    const a = { ok: true, data: { title: 'x', why: 'y', n: 1.23456 } };
    const b = { data: { n: 1.23456, why: 'y', title: 'x' }, ok: true };
    expect(encodeForModel(a)).toBe(encodeForModel(b));
  });

  it('never makes a result longer: long text stays compact JSON', () => {
    const doc = { ok: true, data: { markdown: 'line\n'.repeat(500) } };
    expect(encodeForModel(doc).length).toBeLessThanOrEqual(JSON.stringify(doc).length);
  });

  it('leaves whole numbers exactly as they are', () => {
    const back = decode(encodeForModel({ a: 123456789, b: 95879 })) as Record<string, number>;
    expect(back).toEqual({ a: 123456789, b: 95879 });
  });
});
