import { describe, expect, it } from 'vitest';
import { PipeParamError } from '../errors';
import { PIPES } from '../pipes.generated';
import type { PipeDefinition } from '../pipe-types';
import { renderPipe } from '../render';
import { tableRefs } from '../sql-refs';
import { ENDPOINT_NAMES } from '../pipe-registry.generated';

/*
 * Every endpoint must render to one runnable SELECT: no template left, no read of a node or pipe left
 * for the backend to resolve. scripts/analytics/verify-pipes.ts checks the rows against Tinybird.
 */

const WS = '11111111-1111-1111-1111-111111111111';

function sample(type: string | undefined): string {
  if (!type) return '1';
  if (type.startsWith('Array(')) return /Int/.test(type) ? '1,2' : /Float/.test(type) ? '0.5,1' : 'a,b';
  if (type === 'Date') return '2026-01-01';
  if (type.startsWith('DateTime')) return '2026-01-01 00:00:00';
  if (/Int/.test(type)) return '1';
  if (/Float/.test(type)) return '0.5';
  return 'x';
}

// Some pipes read a date outside any `defined()` check without declaring it required, as Tinybird allows.
const DATES = /^(date|prev_date|prev|exec)_(from|to)$/;

function params(def: PipeDefinition, all: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of def.params) if (p.required || all || DATES.test(p.name)) out[p.name] = p.name === 'workspace_id' ? WS : sample(p.type);
  return out;
}

const endpoints = Object.values(PIPES).filter((p) => p.kind === 'endpoint');

describe('renderPipe', () => {
  it('knows every endpoint in the registry', () => {
    expect(endpoints.map((e) => e.name).sort()).toEqual([...ENDPOINT_NAMES].sort());
  });

  it.each(endpoints.map((e) => e.name))('%s renders with required and with all parameters', (name) => {
    const def = PIPES[name];
    const others = new Set([...def.nodes.map((n) => n.name), ...Object.keys(PIPES)]);
    for (const all of [false, true]) {
      const { sql } = renderPipe(name, params(def, all));
      expect(sql).not.toMatch(/\{\{|\{%/);
      expect(sql).toMatch(/^(?:\s+|--[^\n]*\n)*\(?\s*(WITH|SELECT)\b/i);
      expect(tableRefs(sql).filter((r) => others.has(r.name)).map((r) => r.name)).toEqual([]);
    }
  });

  it.each(Object.values(PIPES).filter((p) => p.kind !== 'endpoint').map((p) => p.name))('%s (materialization, copy or pipe) renders', (name) => {
    const { sql } = renderPipe(name, params(PIPES[name], true));
    expect(sql).not.toMatch(/\{\{|\{%/);
  });

  it('inlines nodes and pipes as aliased subqueries', () => {
    const { sql } = renderPipe('overview_kpis', { workspace_id: WS, brand_id: WS, date_from: '2026-01-01', date_to: '2026-01-31', prev_date_from: '2025-12-01' });
    expect(sql).toContain(') AS scoped_mentions_daily');
    expect(sql).not.toMatch(/FROM\s+scoped_mentions_daily\b/);
  });

  it('refuses a missing required parameter like Tinybird does', () => {
    expect(() => renderPipe('ai_traffic_kpis', { workspace_id: WS, date_from: '2026-01-01' })).toThrow(PipeParamError);
    const err = (() => {
      try {
        renderPipe('ai_traffic_kpis', { workspace_id: WS });
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(PipeParamError);
    expect((err as PipeParamError).params.sort()).toEqual(['date_from', 'date_to', 'prev_date_from']);
    expect((err as PipeParamError).status).toBe(400);
  });

  it('renders the default of a required parameter that has one, as Tinybird does', () => {
    const { sql } = renderPipe('ga_dimension_breakdown', { workspace_id: WS, property_id: 'p', date_from: '2026-01-01', date_to: '2026-01-31', prev_date_from: '2025-12-01', prev_date_to: '2025-12-31' });
    expect(sql).toContain("dimension = 'page'");
  });

  it('sends arrays and skips empty values exactly as the endpoint API receives them', () => {
    const base = { workspace_id: WS, brand_id: WS, date_from: '2026-01-01', date_to: '2026-01-31', prev_date_from: '2025-12-01' };
    expect(renderPipe('overview_kpis', { ...base, prompt_ids: ['p1', 'p2'] }).sql).toContain("['p1','p2']");
    expect(renderPipe('overview_kpis', { ...base, prompt_ids: undefined, platform: '' }).sql).toBe(renderPipe('overview_kpis', base).sql);
  });
});
