import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { assertWorkspaceScoped } from '../tenancy';

/**
 * Tenancy and token guards for Tinybird.
 *
 * The app reads every endpoint with ONE static token (`dashboard_read`) that can see every workspace,
 * so isolation rests on two things this file pins:
 *   1. every endpoint pipe declares `workspace_id` as a required param and never reads it optionally;
 *   2. the app never sends a read without one: queryPipe (and the site-health reader) reject a missing
 *      or zero workspace_id, and every API route that imports a read helper resolves the workspace
 *      through a session/membership resolver first (a lighter, name-based check).
 * It also keeps the token split honest: no admin token in application code, the delete token only in
 * delete helpers, and ReplacingMergeTree tables that are appended without a delete read with FINAL.
 */

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const TB = path.join(ROOT, 'tinybird');
const SRC = path.join(ROOT, 'src');
// Paid code (ee/) reads Tinybird too, so it is held to the same rules when present.
const EE = path.join(ROOT, 'ee');

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === '__tests__' ? [] : files(p, ext);
    return ext.test(e.name) ? [p] : [];
  });
}
const rel = (p: string) => path.relative(ROOT, p);
/** File source without comment lines, so a doc comment naming a token or API is not a use of it. */
const code = (f: string) => readFileSync(f, 'utf8').replace(/^\s*(\*|\/\/|\/\*).*$/gm, '');
const endpoints = files(path.join(TB, 'endpoints'), /\.pipe$/);
const srcFiles = [...files(SRC, /\.(ts|tsx)$/), ...(existsSync(EE) ? files(EE, /\.(ts|tsx)$/) : [])];

describe('endpoint pipes', () => {
  it('finds the endpoints', () => {
    expect(endpoints.length).toBeGreaterThan(100);
  });

  it('every endpoint declares workspace_id as a required String param', () => {
    const missing = endpoints.filter(
      (f) => !/\{\{\s*String\(\s*workspace_id\s*,[^}]*required\s*=\s*True[^}]*\)\s*\}\}/.test(readFileSync(f, 'utf8')),
    );
    expect(missing.map(rel)).toEqual([]);
  });

  it('no endpoint reads workspace_id without required=True or treats it as optional', () => {
    const bad = endpoints.flatMap((f) => {
      const src = readFileSync(f, 'utf8');
      const loose = [...src.matchAll(/\{\{\s*\w+\(\s*workspace_id\b[^}]*\}\}/g)]
        .map((m) => m[0])
        .filter((m) => !/required\s*=\s*True/.test(m));
      if (/defined\(\s*workspace_id\s*\)/.test(src)) loose.push('defined(workspace_id)');
      return loose.map((m) => `${rel(f)}: ${m}`);
    });
    expect(bad).toEqual([]);
  });

  /*
   * These ReplacingMergeTree tables are re-appended without a delete first (Bing re-sends its whole
   * window every sync) or are rebuilt by a copy (page_daily), so a read without FINAL overcounts.
   * Bing without FINAL read clicks 23-53% high (Sep 2026).
   */
  const MUST_FINAL = ['bing_totals_daily', 'bing_query_daily', 'bing_page_daily', 'page_daily', 'dim_shopping_products'];

  it('reads deduplicating tables with FINAL', () => {
    const bad = endpoints.flatMap((f) => {
      const src = readFileSync(f, 'utf8');
      return MUST_FINAL.flatMap((t) => {
        const re = new RegExp(`(?:FROM|JOIN)\\s+(?:${t}\\b|\\{\\{\\s*table\\('${t}'\\)\\s*\\}\\})(?!\\s+FINAL)|\\{\\{\\s*table\\('${t}'\\)\\s*\\}\\}(?!\\s+FINAL)`, 'g');
        return [...src.matchAll(re)].map((m) => `${rel(f)}: ${m[0]}`);
      });
    });
    expect(bad).toEqual([]);
  });

  /*
   * The GSC and GA4 syncs re-send days as a new version and never delete (src/lib/tinybird/commits.ts),
   * so every read of these tables must keep only the version committed in slice_commits, or a re-sent
   * day counts twice. The key is the table, the value the slice_commits datasource its commits use
   * (gsc_facts_by_page is filled from gsc_facts with the same ingested_at). FINAL is not a substitute:
   * it cannot drop a combination Google stopped returning, and it cost 4 to 8x on gsc_facts.
   */
  const COMMITTED: Record<string, string> = {
    gsc_facts: 'gsc_facts', gsc_facts_by_page: 'gsc_facts', gsc_totals_daily: 'gsc_totals_daily', gsc_page_daily: 'gsc_page_daily',
    ga_traffic_daily: 'ga_traffic_daily', ga_events_daily: 'ga_events_daily', ga_breakdowns_daily: 'ga_breakdowns_daily',
  };
  // Raw copies are not readers: they move every version and the target's readers filter.
  const RAW_COPIES = ['slice_commits_backfill.pipe', 'gsc_facts_by_page_backfill.pipe'];
  const readers = [...endpoints, ...files(path.join(TB, 'copies'), /\.pipe$/)].filter((f) => !RAW_COPIES.includes(path.basename(f)));
  /** Each node's SQL, so a filter in one node cannot vouch for a read in another. */
  const nodes = (src: string) => src.split(/^NODE\s+/m).slice(1);

  function commitProblems(node: string): string[] {
    return Object.entries(COMMITTED).flatMap(([table, ds]) => {
      const reads = new RegExp(`(?:FROM|JOIN)\\s+(?:${table}\\b(?!_)|\\{\\{\\s*table\\('${table}'\\)\\s*\\}\\})|\\{\\{\\s*table\\('${table}'\\)\\s*\\}\\}`).test(node);
      if (!reads) return [];
      const problems: string[] = [];
      if (!/\bslice_commits\b/.test(node) || !new RegExp(`datasource\\s*(?:=|IN)[^\\n]*'${ds}'`).test(node)) problems.push(`${table}: no slice_commits filter`);
      if (new RegExp(`(?:${table}\\b(?!_)|table\\('${table}'\\)\\s*\\}\\})\\s+FINAL`).test(node)) problems.push(`${table}: FINAL`);
      return problems;
    });
  }

  it('reads re-synced tables through their slice_commits version', () => {
    const bad = readers.flatMap((f) =>
      nodes(readFileSync(f, 'utf8')).flatMap((node) => commitProblems(node).map((p) => `${rel(f)} [${node.split('\n')[0]}] ${p}`)),
    );
    expect(bad).toEqual([]);
  });

  it('would catch a reader without the commit filter, with FINAL, or with another table\'s commits', () => {
    expect(commitProblems('SELECT sum(clicks) FROM gsc_facts WHERE workspace_id = 1')).toEqual(['gsc_facts: no slice_commits filter']);
    expect(commitProblems("SELECT 1 FROM gsc_facts_by_page FINAL WHERE (date, ingested_at) IN (SELECT date, max(version) FROM slice_commits WHERE datasource = 'gsc_facts')")).toEqual(['gsc_facts_by_page: FINAL']);
    expect(commitProblems("SELECT 1 FROM {{table('gsc_totals_daily')}} WHERE (date, ingested_at) IN (SELECT date, max(version) FROM slice_commits WHERE datasource = 'gsc_facts')")).toEqual(['gsc_totals_daily: no slice_commits filter']);
    expect(commitProblems("SELECT 1 FROM gsc_page_daily WHERE (date, ingested_at) IN (SELECT date, max(version) FROM slice_commits WHERE datasource = 'gsc_page_daily')")).toEqual([]);
  });
});

describe('app-side tenancy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('assertWorkspaceScoped accepts a uuid and rejects missing, zero and junk ids', () => {
    expect(() => assertWorkspaceScoped('p', { workspace_id: '59ed8f73-e1db-42e6-bd4c-d849995f78fe' })).not.toThrow();
    for (const workspace_id of [undefined, null, '', '00000000-0000-0000-0000-000000000000', 'orchly', 42]) {
      expect(() => assertWorkspaceScoped('p', { workspace_id })).toThrow(/workspace_id/);
    }
  });

  it('queryPipe refuses an unscoped read before calling Tinybird', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    process.env.TINYBIRD_READ_TOKEN ??= 'test-token';
    const { queryPipe } = await import('../query');
    await expect(queryPipe('overview_kpis', { date_from: '2026-01-01' })).rejects.toThrow(/workspace_id/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // Names of the helpers routes use to turn a session (or plugin key / share token) into a workspace.
  const RESOLVERS = /\b(shoppingContextFor|authenticatePluginRequest|getWorkspaceContext|resolveWorkspace\w*|authorizeMember|requireMember|workspace_members|shared_reports)\b/;

  // route() (src/lib/route) proves membership before the handler runs, unless the route opts out of it.
  const memberRoute = (src: string) => /from ['"]@\/lib\/route['"]/.test(src) && !/access:\s*['"](public|user)['"]/.test(src);

  it('every API route that reads Tinybird resolves the workspace through a known resolver', () => {
    const readers = srcFiles.filter(
      (f) => (f.includes(`${path.sep}app${path.sep}`) || (f.startsWith(EE) && f.includes(`${path.sep}api${path.sep}`))) &&
        /from ['"](@\/lib\/tinybird\/query|@\/lib\/analytics\/query|@ee\/site-health\/lib\/tb-endpoints)['"]/.test(readFileSync(f, 'utf8')),
    );
    expect(readers.length).toBeGreaterThan(10);
    expect(readers.filter((f) => !RESOLVERS.test(readFileSync(f, 'utf8')) && !memberRoute(readFileSync(f, 'utf8'))).map(rel)).toEqual([]);
  });

  it('only the Tinybird analytics adapter calls endpoint pipes directly', () => {
    // queryPipe (src/lib/tinybird/query.ts) and the Site Health reader both read through it.
    const allowed = ['src/lib/analytics/tinybird.ts'];
    const direct = srcFiles.filter((f) => /\/v0\/pipes\//.test(code(f))).map(rel);
    expect(direct.filter((f) => !allowed.includes(f))).toEqual([]);
  });
});

describe('token split', () => {
  it('application code never reads the admin or signing token', () => {
    const bad = srcFiles
      .filter((f) => /TINYBIRD_(ADMIN|SIGNING)_TOKEN/.test(code(f)))
      .map(rel);
    expect(bad).toEqual([]);
  });

  it('only delete helpers use the delete token, /v0/sql or the datasource delete API', () => {
    const DELETE_HELPERS = [
      'src/lib/tinybird/client.ts',
      // The one delete path: count guard, shared delete slots, 429 backoff (GSC / GA4 no longer delete).
      'src/lib/tinybird/delete.ts',
      // The startup env check names it to report whether it is set; it never uses the value.
      'src/lib/env.ts',
    ];
    const bad = srcFiles
      // Generated pipe data quotes the .pipe descriptions, which mention /v0/sql; it holds no code.
      .filter((f) => !f.endsWith('.generated.ts'))
      .filter((f) => /tinybirdDeleteToken|TINYBIRD_DELETE_TOKEN|\/v0\/sql|\/v0\/datasources\//.test(code(f)))
      .map(rel)
      .filter((f) => !DELETE_HELPERS.includes(f));
    expect(bad).toEqual([]);
  });
});
