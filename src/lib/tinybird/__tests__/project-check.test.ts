import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkProject, referencedNames } from '../../../../scripts/tinybird/check-project';

/** scripts/tinybird/check-project.ts, the secret-free Tinybird check CI runs on every push. */
const ROOT = path.resolve(import.meta.dirname, '../../../..');

function project(files: Record<string, string>, src: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'tb-check-'));
  for (const [rel, body] of Object.entries({ ...files, ...Object.fromEntries(Object.entries(src).map(([k, v]) => [`../src/${k}`, v])) })) {
    const p = path.join(dir, 'tinybird', rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return checkProject(path.join(dir, 'tinybird'), path.join(dir, 'src'));
}

const DS = (token = true) => `${token ? 'TOKEN "app_ingest" APPEND\n\n' : ''}SCHEMA >\n    \`workspace_id\` UUID\n\nENGINE "MergeTree"\n`;
const ENDPOINT = (from: string, token = true) => `${token ? 'TOKEN "dashboard_read" READ\n\n' : ''}NODE n\nSQL >\n    %\n    SELECT * FROM ${from} WHERE workspace_id = {{String(workspace_id, '00000000-0000-0000-0000-000000000000', required=True)}}\n\nTYPE endpoint\n`;

describe('Tinybird project check', () => {
  it('passes on the repo', () => {
    expect(checkProject(path.join(ROOT, 'tinybird'), path.join(ROOT, 'src'))).toEqual([]);
  });

  it('flags a read of a removed datasource, a missing token, and an unscoped endpoint', () => {
    const errors = project({
      'datasources/a.datasource': DS(),
      'endpoints/reads_gone.pipe': ENDPOINT('audit_scores'),
      'endpoints/no_token.pipe': ENDPOINT('a', false),
      'endpoints/unscoped.pipe': 'TOKEN "dashboard_read" READ\n\nNODE n\nSQL >\n    SELECT * FROM a\n\nTYPE endpoint\n',
    });
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringMatching(/reads_gone\.pipe: reads audit_scores/),
      expect.stringMatching(/no_token\.pipe: endpoint without TOKEN "dashboard_read" READ/),
      expect.stringMatching(/unscoped\.pipe: endpoint without a required workspace_id/),
    ]));
  });

  it('flags a datasource the app appends to without the app_ingest token, and a missing copy target', () => {
    const errors = project(
      {
        'datasources/a.datasource': DS(false),
        'copies/c.pipe': 'NODE n\nSQL >\n    SELECT * FROM a\n\nTYPE COPY\nTARGET_DATASOURCE gone\n',
      },
      { 'lib/x.ts': "await ingest('a', rows);\nawait ingest('nope', rows);\n" },
    );
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringMatching(/a\.datasource: the app appends to it .* does not declare TOKEN "app_ingest" APPEND/),
      expect.stringMatching(/appends to nope, which has no \.datasource file/),
      expect.stringMatching(/c\.pipe: target datasource gone does not exist/),
    ]));
  });

  it('reads table() names, skips subqueries, table functions, CTEs and template-split joins', () => {
    const sql = `
      WITH t AS (SELECT 1)
      SELECT * FROM {{table('gsc_facts')}} f
      {% if x %} FULL OUTER JOIN {% else %} LEFT JOIN {% end %} other_node o USING (k)
      JOIN (SELECT * FROM numbers(3)) n ON 1
      JOIN t ON 1 -- FROM not_a_table
      WHERE x = 'FROM nothing'`;
    expect(referencedNames(sql).sort()).toEqual(['gsc_facts', 'other_node']);
  });
});

describe('Tinybird drift diff', () => {
  it('reports live-only, repo-only and type changes, and ignores untyped pipes', async () => {
    const { diffObjects, livePipeKind } = await import('../../../../scripts/tinybird/drift-check');
    const repo = new Map([['a', 'datasource'], ['e', 'endpoint'], ['c', 'copy'], ['new', 'endpoint'], ['p', 'pipe']] as const);
    const live = new Map([['a', 'datasource'], ['e', 'copy'], ['c', 'copy'], ['old', 'materialized'], ['p', 'endpoint']] as const);
    expect(diffObjects(new Map(repo), new Map(live))).toEqual([
      'live only:  materialized old (the next deploy would try to delete it)',
      'repo only:  endpoint new (not deployed yet)',
      'type differs: e is endpoint in the repo, copy live',
    ]);
    expect(livePipeKind({ type: 'endpoint' })).toBe('endpoint');
    expect(livePipeKind({ copy_node: 'x' })).toBe('copy');
    expect(livePipeKind({})).toBe('pipe');
  });
});
