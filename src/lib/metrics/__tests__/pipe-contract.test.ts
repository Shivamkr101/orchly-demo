import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Every metrics source (lib/metrics) must send each pipe the parameters that pipe REQUIRES.
 *
 * get_ai_traffic failed 6 of 7 production calls for weeks because two pipes require the comparison
 * window and the tool never sent it; nothing noticed until a customer asked. This runs every metric
 * of every Tinybird-backed tool against a recording stub and checks each call against the
 * `required=True` params declared in tinybird/endpoints/<pipe>.pipe.
 */

const calls: { pipe: string; params: Record<string, unknown> }[] = [];

vi.mock('@/lib/tinybird/query', () => {
  const record = async (pipe: string, params: Record<string, unknown>) => {
    calls.push({ pipe, params });
    return [];
  };
  return {
    queryPipe: record,
    queryPipeOne: async (pipe: string, params: Record<string, unknown>) => { await record(pipe, params); return null; },
    cachedQueryPipe: record,
    cachedQueryPipeOne: async (pipe: string, params: Record<string, unknown>) => { await record(pipe, params); return null; },
    cachedQueryPipeOrganic: record,
  };
});

vi.mock('@/lib/metrics/identifiers', () => ({
  resolveGscSite: async () => 'sc-domain:example.com',
  resolveOwnBrandId: async () => '11111111-1111-1111-1111-111111111111',
  resolveGa4Property: async () => 'properties/123',
}));

const ENDPOINTS = path.resolve(import.meta.dirname, '../../../../tinybird/endpoints');

function requiredParams(pipe: string): string[] {
  const file = path.join(ENDPOINTS, `${pipe}.pipe`);
  if (!existsSync(file)) return [];
  const src = readFileSync(file, 'utf8');
  const out = new Set<string>();
  for (const m of src.matchAll(/\{\{\s*\w+\(\s*(\w+)[^}]*required\s*=\s*True[^}]*\}\}/g)) out.add(m[1]);
  return [...out];
}

const SOURCES = ['ai-visibility', 'search-console', 'google-analytics', 'bing', 'ai-traffic'];

describe('metrics sources send every required pipe parameter', () => {
  beforeEach(() => { calls.length = 0; });

  for (const file of SOURCES) {
    it(file, async () => {
      const mod = await import(`../${file}`);
      const source = Object.values(mod).find((v: any) => v && typeof v === 'object' && 'views' in v && 'run' in v) as any;
      expect(source, `${file} exports a source`).toBeDefined();
      const views = Object.keys(source.views);
      expect(views.length).toBeGreaterThan(0);

      const missing: string[] = [];
      for (const view of views) {
        calls.length = 0;
        // Supabase-backed lookups have no database here and may throw; only the pipe calls matter.
        await source.run(view, {}, { workspaceId: '00000000-0000-0000-0000-000000000001' }).catch(() => {});
        for (const c of calls) {
          for (const p of requiredParams(c.pipe)) {
            if (c.params[p] === undefined || c.params[p] === null || c.params[p] === '') {
              missing.push(`${source.name}(${view}) -> ${c.pipe} is missing "${p}"`);
            }
          }
        }
      }
      expect(missing).toEqual([]);
      // The first import of a large source compiles its whole module graph, which can take over
      // 30s on a CI runner.
    }, 120_000);
  }
});
