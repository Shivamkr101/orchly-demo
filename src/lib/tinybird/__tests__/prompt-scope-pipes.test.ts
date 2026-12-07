import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { SCOPED_ROLLUPS, applyPromptScope, renderScopedPipe, scopedPipeName } from '../prompt-scope-pipes';

/**
 * The tag filter reaches Tinybird as `prompt_ids`. These guards keep every pipe honouring it:
 * a scoped rollup twin that drifted from its materialized view would compute different numbers
 * under a tag filter, and a new endpoint that forgot the scope would silently ignore the filter.
 * Fix either by running `npx tsx scripts/tinybird/apply-prompt-scope.ts`.
 */

const TB = path.join(__dirname, '../../../../tinybird');

describe('prompt scope pipes', () => {
  it.each(Object.keys(SCOPED_ROLLUPS))('%s twin matches its materialized view', (rollup) => {
    const mv = readFileSync(path.join(TB, 'materializations', `${SCOPED_ROLLUPS[rollup].mv}.pipe`), 'utf8');
    const file = path.join(TB, 'pipes', `${scopedPipeName(rollup)}.pipe`);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(renderScopedPipe(rollup, mv));
  });

  it('every endpoint honours prompt_ids and reads rollups through their scoped twins', () => {
    const stale = readdirSync(path.join(TB, 'endpoints'))
      .filter((f) => f.endsWith('.pipe'))
      .filter((f) => {
        const src = readFileSync(path.join(TB, 'endpoints', f), 'utf8');
        return applyPromptScope(src) !== src;
      });
    expect(stale).toEqual([]);
  });

  it('adds the scope under a workspace filter on raw events', () => {
    const pipe = [
      'NODE n',
      'SQL >',
      '    %',
      '    SELECT count() FROM events_mentions',
      "    WHERE workspace_id = {{String(workspace_id, '00000000-0000-0000-0000-000000000000', required=True)}}",
      '    GROUP BY 1',
    ].join('\n');
    expect(applyPromptScope(pipe)).toContain("AND prompt_id IN {{Array(prompt_ids, 'String')}}");
    expect(applyPromptScope(applyPromptScope(pipe))).toBe(applyPromptScope(pipe));
  });

  it('scopes citations through their executions and rollups through twins', () => {
    const pipe = [
      'NODE n',
      'SQL >',
      '    %',
      '    SELECT count() FROM events_citations c',
      "    WHERE c.workspace_id = {{String(workspace_id, '00000000-0000-0000-0000-000000000000', required=True)}}",
      '    UNION ALL',
      '    SELECT countMerge(mention_rows) FROM rollup_mentions_daily',
      "    WHERE workspace_id = {{String(workspace_id, '00000000-0000-0000-0000-000000000000', required=True)}}",
    ].join('\n');
    const out = applyPromptScope(pipe);
    expect(out).toContain('AND c.execution_id IN (SELECT execution_id FROM events_executions');
    expect(out).toContain('FROM scoped_mentions_daily');
    expect(out.match(/defined\(prompt_ids\)/g)?.length).toBe(1);
  });
});
