import { describe, expect, it, beforeAll } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeParquet, withSandbox } from '../duck';
import { checkSql } from '../guard';
import { inferColumns, knownRole } from '../roles';
import type { ResultColumn } from '../types';

const ID = 'r_aaaaaaaaaaaaaaaa';
const rows = [
  { query: 'frp grating', page: '/a', date: '2026-10-01', clicks: 10, impressions: 100, ctr: 0.1, position: 4 },
  { query: 'frp grating', page: '/b', date: '2026-10-02', clicks: 0, impressions: 900, ctr: 0, position: 14 },
  { query: 'nosing', page: '/a', date: '2026-10-02', clicks: 5, impressions: 50, ctr: 0.1, position: 2.5 },
];
let file: string;
let columns: ResultColumn[];

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'res-test-'));
  file = join(dir, `${ID}.parquet`);
  columns = inferColumns(rows);
  await writeParquet(rows, columns, file);
});

const run = (sql: string) => withSandbox([{ id: ID, path: file }], null, async (c) => {
  await checkSql(c, sql, new Map([[ID, columns]]));
  return (await c.runAndReadAll(sql)).getRowObjectsJson();
});

describe('roles', () => {
  it('knows Orchly ratios, measures and comparison columns', () => {
    const byName = Object.fromEntries(columns.map((c) => [c.name, c]));
    expect(byName.clicks.role).toBe('measure');
    expect(byName.ctr.role).toBe('ratio');
    expect(byName.position).toMatchObject({ role: 'ratio', lowerIsBetter: true });
    expect(byName.date).toMatchObject({ role: 'time', dateOnly: true });
    expect(byName.query.role).toBe('dimension');
    expect(knownRole('clicks_change')?.role).toBe('measure');
    expect(knownRole('position_change')?.role).toBe('non_additive');
    expect(knownRole('clicks_pct')?.role).toBe('non_additive');
    expect(knownRole('share_of_voice_prev')?.role).toBe('ratio');
  });
});

describe('SQL over a saved result', () => {
  it('runs a grouped query and recomputes ratios from their parts', async () => {
    const out = await run(`SELECT query, SUM(clicks) AS clicks, SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position FROM ${ID} GROUP BY query ORDER BY query`);
    expect(out).toEqual([
      { query: 'frp grating', clicks: '10', position: 13 },
      { query: 'nosing', clicks: '5', position: 2.5 },
    ]);
  });

  it('refuses averaging a ratio and says how to compute it', async () => {
    await expect(run(`SELECT AVG(position) FROM ${ID}`)).rejects.toMatchObject({ code: 'validation_error', fix: expect.stringContaining('SUM(position * impressions)') });
    await expect(run(`SELECT SUM(ctr) FROM ${ID}`)).rejects.toThrow(/ratio/);
  });

  it('allows min and max on a ratio', async () => {
    await expect(run(`SELECT MIN(position), MAX(ctr) FROM ${ID}`)).resolves.toHaveLength(1);
  });

  it('refuses anything that is not one SELECT over owned results', async () => {
    await expect(run(`SELECT 1; SELECT 2`)).rejects.toThrow(/exactly one statement/);
    await expect(run(`SELECT * FROM r_bbbbbbbbbbbbbbbb`)).rejects.toThrow();
    await expect(run(`SELECT * FROM read_csv('/etc/hosts')`)).rejects.toThrow();
    await expect(run(`COPY ${ID} TO '/tmp/x.csv'`)).rejects.toThrow();
  });

  it('cannot read files outside the sandbox even without the guard', async () => {
    const raw = withSandbox([{ id: ID, path: file }], null, (c) => c.runAndReadAll(`SELECT * FROM read_text('/etc/hosts')`));
    await expect(raw).rejects.toThrow();
    const unlock = withSandbox([{ id: ID, path: file }], null, (c) => c.run(`SET enable_external_access = true`));
    await expect(unlock).rejects.toThrow();
  });
});
