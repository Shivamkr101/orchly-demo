/**
 * How the tag filter (`prompt_ids`) reaches every AI-visibility and Shopping pipe: raw events filter
 * on prompt_id, citations go through events_executions, and rollups (which drop prompt_id) read a
 * `scoped_<name>` pipe that computes the same aggregate live from raw. Rollups are only ~1.3x smaller
 * than raw, so the live read costs 8-56 ms. Regenerate with scripts/tinybird/apply-prompt-scope.ts.
 */

const ZERO = "'00000000-0000-0000-0000-000000000000'";
const WORKSPACE = `{{String(workspace_id, ${ZERO}, required=True)}}`;
const PROMPTS = `{{Array(prompt_ids, 'String')}}`;

/** Rollups that drop prompt_id, with the materialized view that fills each. */
export const SCOPED_ROLLUPS: Record<string, { mv: string; via: 'prompt' | 'execution' }> = {
  rollup_mentions_daily: { mv: 'mv_mentions_daily', via: 'prompt' },
  rollup_citations_daily: { mv: 'mv_citations_daily', via: 'execution' },
  rollup_executions_daily: { mv: 'mv_executions_daily', via: 'prompt' },
  rollup_fanouts_daily: { mv: 'mv_fanouts_daily', via: 'prompt' },
  rollup_product_daily: { mv: 'mv_product_daily', via: 'prompt' },
  rollup_shopping_brand_daily: { mv: 'mv_shopping_brand_daily', via: 'prompt' },
  rollup_shopping_merchant_daily: { mv: 'mv_shopping_merchant_daily', via: 'prompt' },
  rollup_shopping_signals_daily: { mv: 'mv_shopping_signals_daily', via: 'prompt' },
};

/** Tables that carry prompt_id directly. */
const PROMPT_TABLES = new Set([
  'events_mentions',
  'events_executions',
  'events_fanouts',
  'events_shopping_products',
  'events_shopping_merchants',
  'events_product_mentions',
]);

/** Tables without prompt_id that can still be scoped through execution_id. */
const EXECUTION_TABLES = new Set(['events_citations']);

export const scopedPipeName = (rollup: string) => rollup.replace(/^rollup_/, 'scoped_');

/*
 * The window a scoped read can need, as a bound on event_time: from the earliest of date_from minus
 * one window length (shopping_products_table derives its comparison window that way), prev_date_from
 * and prev_from, to the end of date_to. No endpoint reading a scoped twin looks outside it. Without
 * it a tag-filtered read would aggregate the workspace's whole history before the endpoint's own day
 * filter threw most of it away. Applied only when both ends are given; otherwise unbounded.
 */
const D_FROM = '{{Date(date_from)}}';
const D_TO = '{{Date(date_to)}}';
const WINDOW_BOUND =
  `{% if defined(date_from) and defined(date_to) %} AND event_time >= toDateTime(least(` +
  `toDate(${D_FROM}) - (toDate(${D_TO}) - toDate(${D_FROM}) + 1)` +
  `{% if defined(prev_date_from) %}, toDate({{Date(prev_date_from)}}){% end %}` +
  `{% if defined(prev_from) %}, toDate({{Date(prev_from)}}){% end %}))` +
  ` AND event_time < toDateTime(toDate(${D_TO}) + 1) {% end %}`;

const condition = (via: 'prompt' | 'execution', alias = '') =>
  via === 'prompt'
    ? `${alias}prompt_id IN ${PROMPTS}`
    : `${alias}execution_id IN (SELECT execution_id FROM events_executions WHERE workspace_id = ${WORKSPACE} AND prompt_id IN ${PROMPTS})`;

/** The execution lookup for a scoped twin, bounded to the same window (an execution and its rows share event_time). */
const boundedExecutionCondition =
  `execution_id IN (SELECT execution_id FROM events_executions WHERE workspace_id = ${WORKSPACE} AND prompt_id IN ${PROMPTS} ${WINDOW_BOUND})`;

/** The scoped twin of a rollup, rendered from the source of its materialized view. */
export function renderScopedPipe(rollup: string, mvSource: string): string {
  const spec = SCOPED_ROLLUPS[rollup];
  const sql = mvSource.match(/\nSQL >\n([\s\S]*?)\n\s*\n(?:TYPE|DATASOURCE)/)?.[1];
  if (!spec || !sql) throw new Error(`Cannot render ${scopedPipeName(rollup)} from ${spec?.mv}`);
  const groupAt = sql.search(/\n\s*GROUP BY /);
  if (groupAt < 0) throw new Error(`${spec.mv} has no GROUP BY`);
  const source = sql.match(/\bFROM (events_\w+)/)?.[1];
  const live = [
    sql.slice(0, groupAt),
    `    WHERE workspace_id = ${WORKSPACE}`,
    `      AND ${spec.via === 'prompt' ? condition('prompt') : boundedExecutionCondition}`,
    `      ${WINDOW_BOUND}`,
    sql.slice(groupAt + 1),
  ].join('\n');

  return `DESCRIPTION >
    Generated from materializations/${spec.mv}.pipe by src/lib/tinybird/prompt-scope-pipes.ts. Do not edit.
    ${rollup} narrowed to the prompts in \`prompt_ids\` (the tag filter). Without prompt_ids it is the
    stored rollup, unchanged; with them, the same aggregate states computed live from ${source}.

NODE ${scopedPipeName(rollup)}_node
SQL >
    %
    {% if defined(prompt_ids) %}
${live}
    {% else %}
    SELECT * FROM ${rollup}
    {% end %}
`;
}

/** Paren depth of `text` read left to right (template tags are balanced, so they cancel out). */
function depth(text: string): number {
  let d = 0;
  for (const ch of text) {
    if (ch === '(') d++;
    else if (ch === ')') d--;
  }
  return d;
}

/**
 * The table a WHERE reads: the last FROM/JOIN at the same nesting level before it, matched on the
 * WHERE's alias when it has one.
 */
function tableForWhere(before: string, alias: string | undefined): string | null {
  let found: string | null = null;
  for (const m of before.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)) {
    if (depth(before.slice(m.index!)) !== 0) continue;
    if (alias && m[2] !== alias && m[1] !== alias) continue;
    found = m[1];
  }
  return found;
}

const WHERE_LINE = /^(\s*)WHERE (?:(\w+)\.)?workspace_id = \{\{String\(workspace_id\b.*$/;
const BLOCK_END = /^\s*(GROUP BY|ORDER BY|LIMIT|HAVING|SETTINGS|UNION|NODE|\)|SELECT)\b/;

/**
 * Make an endpoint honour `prompt_ids`: point rollup reads at their scoped twins and add the scope
 * line under each workspace filter on a prompt-attributable table. Idempotent.
 */
export function applyPromptScope(pipeSource: string): string {
  let src = pipeSource;
  for (const rollup of Object.keys(SCOPED_ROLLUPS)) {
    src = src.replace(new RegExp(`\\b(FROM|JOIN)(\\s+)${rollup}\\b`, 'g'), `$1$2${scopedPipeName(rollup)}`);
  }

  const lines = src.split('\n');
  const out: string[] = [];
  let nodeStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out.push(line);
    if (line.startsWith('NODE ')) nodeStart = i;
    const m = line.match(WHERE_LINE);
    if (!m) continue;

    const [, indent, alias] = m;
    const table = tableForWhere(lines.slice(nodeStart, i).join('\n') + '\n' + line.slice(0, line.indexOf('WHERE')), alias);
    const via = table && PROMPT_TABLES.has(table) ? 'prompt' : table && EXECUTION_TABLES.has(table) ? 'execution' : null;
    if (!via) continue;

    // Already scoped (a pipe that takes prompt_ids for its own reasons, or a re-run).
    let scoped = false;
    for (let j = i + 1; j < lines.length && !BLOCK_END.test(lines[j]); j++) {
      if (lines[j].includes('prompt_ids')) scoped = true;
    }
    if (scoped) continue;
    out.push(`${indent}  {% if defined(prompt_ids) %} AND ${condition(via, alias ? `${alias}.` : '')} {% end %}`);
  }
  return out.join('\n');
}
