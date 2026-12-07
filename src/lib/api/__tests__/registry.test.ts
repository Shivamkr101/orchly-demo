// The registry, the MCP catalog and the OpenAPI document are generated from definitions that point
// at agent tools and operations by name. These tests fail the build when a name stops existing.
import { describe, expect, it } from 'vitest';
import '@edition/server';
import { endpoints } from '../registry';

const ENDPOINTS = endpoints();
import { openApiDocument } from '../openapi';
import { buildCatalog } from '../mcp/server';
import { GONE } from '../gone';

describe('endpoint registry', () => {
  it('has unique ids and routes, and a scope on everything that touches workspace data', () => {
    const ids = ENDPOINTS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of ENDPOINTS) {
      if (e.workspace !== false) expect(e.scope, `${e.id} has no scope`).toBeTruthy();
    }
  });

  it('declares credits on every endpoint that spends them', () => {
    for (const e of ENDPOINTS.filter((x) => x.scope === 'credits:spend')) {
      expect(e.credits, `${e.id} spends without a credit check`).toBeTruthy();
    }
  });

  it('keeps GET safe: nothing read with GET changes data or spends credits', () => {
    for (const e of ENDPOINTS.filter((x) => x.method === 'GET')) {
      expect(e.kind, `${e.id}`).toBe('read');
      expect(e.credits, `${e.id}`).toBeUndefined();
    }
  });

  it('never serves a path that is also listed as moved', () => {
    for (const e of ENDPOINTS) {
      const concrete = e.path.replace(/\{\w+\}/g, 'x');
      expect(GONE.some((g) => g.path.test(concrete)), `${e.method} ${e.path} is shadowed by a moved path`).toBe(false);
    }
  });
});

describe('MCP catalog', () => {
  const catalog = buildCatalog();

  it('stays inside the tool budget', () => {
    expect(catalog.length).toBeLessThanOrEqual(25);
  });

  it('puts a scope on every variant that touches workspace data', () => {
    for (const { tool, resolved } of catalog) {
      for (const r of resolved) if (r.callable.workspace) expect(r.callable.scope, `${tool.name}.${r.variant.values[0]}`).toBeTruthy();
    }
  });

  it('keeps reads and changes in separate tools', () => {
    for (const { tool, resolved } of catalog) {
      const kinds = new Set(resolved.map((r) => (r.callable.kind === 'read' ? 'read' : 'change')));
      expect(kinds.size, tool.name).toBe(1);
      expect(tool.key, tool.name).toBe(kinds.has('read') ? 'view' : 'action');
    }
  });

  it('checks credits before everything that spends them', () => {
    for (const { tool, resolved } of catalog) {
      for (const r of resolved) if (r.callable.scope === 'credits:spend' || r.callable.kind === 'spend') {
        expect(r.callable.credits ?? r.callable.cost, `${tool.name}.${r.variant.values[0]}`).toBeTruthy();
      }
    }
  });

  it('exposes nothing that publishes, posts, edits the live site or needs the in-app chat', () => {
    const targets = catalog.flatMap(({ resolved }) => resolved.map((r) => ('tool' in r.variant.target ? r.variant.target.tool : '')));
    for (const k of ['publish_content', 'send_slack_message', 'apply_page_fix', 'apply_fix', 'ask_user', 'render_chart', 'web_search', 'scrape_page', 'remember']) {
      expect(targets, k).not.toContain(k);
    }
  });

  it('validates a request against its own variant only', () => {
    const account = catalog.find((c) => c.tool.name === 'get_account')!;
    expect(account.schema.safeParse({ request: { view: 'credits' } }).success).toBe(true);
    expect(account.schema.safeParse({ request: { view: 'nope' } }).success).toBe(false);
  });
});

describe('OpenAPI document', () => {
  const doc = openApiDocument();

  it('covers every endpoint once', () => {
    const ops = Object.values(doc.paths as Record<string, Record<string, { operationId: string }>>).flatMap((p) => Object.values(p).map((o) => o.operationId));
    expect(ops.sort()).toEqual(ENDPOINTS.map((e) => e.id).sort());
  });

  it('declares every path parameter', () => {
    for (const [path, methods] of Object.entries(doc.paths as Record<string, Record<string, any>>)) {
      const want = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const op of Object.values(methods)) {
        const have = op.parameters.filter((p: any) => p.in === 'path').map((p: any) => p.name);
        expect(have.sort(), `${path}`).toEqual(want.sort());
      }
    }
  });
});
