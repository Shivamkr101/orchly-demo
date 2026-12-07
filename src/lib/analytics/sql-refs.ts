/**
 * Table references in rendered ClickHouse SQL: a bare name after FROM, JOIN or IN that is not a
 * function call or a qualified name. String literals, quoted identifiers and comments are skipped,
 * so a value or a comment that mentions a node is never taken for a read of it.
 */

export interface TableRef {
  name: string;
  start: number;
  end: number;
  /** The keyword that introduced it: from, join or in. */
  via: 'from' | 'join' | 'in';
  /** True when an alias follows (`FROM x AS y`, `FROM x y`). */
  aliased: boolean;
}

const REF_KEYWORDS = new Set(['from', 'join', 'in']);

/** Words that can follow a table reference without being its alias. */
const CLAUSE_WORDS = new Set([
  'where', 'prewhere', 'group', 'order', 'limit', 'offset', 'having', 'window', 'qualify', 'settings', 'format',
  'final', 'sample', 'array', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'join', 'any', 'all', 'global',
  'asof', 'semi', 'anti', 'paste', 'on', 'using', 'union', 'intersect', 'except', 'with', 'into', 'and', 'or',
  'not', 'select', 'then', 'else', 'end', 'when', 'is', 'between', 'like', 'ilike', 'in',
]);

type Word = { w: string; start: number; end: number; prev: string; next: string; nextWord: string };

/** Words of the SQL outside literals and comments, with their offsets. */
function words(sql: string): Word[] {
  const out: Word[] = [];
  let prev = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n && sql[j] !== c) j += sql[j] === '\\' ? 2 : 1;
      i = j + 1;
      prev = c === "'" ? 'lit' : 'ident';
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      const eol = sql.indexOf('\n', i);
      i = eol < 0 ? n : eol + 1;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2);
      i = close < 0 ? n : close + 2;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
      let k = j;
      while (k < n && /\s/.test(sql[k])) k++;
      out.push({ w: sql.slice(i, j), start: i, end: j, prev, next: sql[k] ?? '', nextWord: sql.slice(k).match(/^[A-Za-z_]\w*/)?.[0] ?? '' });
      prev = sql.slice(i, j).toLowerCase();
      i = j;
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

/** Bare names read as tables (FROM x, JOIN x, IN x). */
export function tableRefs(sql: string): TableRef[] {
  return words(sql)
    .filter((t) => REF_KEYWORDS.has(t.prev) && t.next !== '(' && t.next !== '.' && !REF_KEYWORDS.has(t.w.toLowerCase()))
    .map((t) => ({
      name: t.w,
      start: t.start,
      end: t.end,
      via: t.prev as TableRef['via'],
      aliased: t.nextWord.toLowerCase() === 'as' || (t.nextWord !== '' && !CLAUSE_WORDS.has(t.nextWord.toLowerCase())),
    }));
}

/** Replace table references (`replace` returns the new text, or undefined to keep the reference). */
export function replaceTableRefs(sql: string, replace: (ref: TableRef) => string | undefined): string {
  let out = '';
  let last = 0;
  for (const r of tableRefs(sql)) {
    const to = replace(r);
    if (to === undefined) continue;
    out += sql.slice(last, r.start) + to;
    last = r.end;
  }
  return out + sql.slice(last);
}
