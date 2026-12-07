import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Tinybird pipe parameters must not be named after a Python built-in.
 *
 * Tinybird renders pipe templates in Python and its deploy check now rejects a parameter that shadows
 * a built-in ("Template Syntax Error: Invalid name: dir"). It also re-checks the LIVE copy of a pipe
 * that a deploy replaces, so one such name that got deployed earlier blocks every later deploy of the
 * whole project, and the admin API cannot remove it (pipes change only through deployments). This
 * catches the name in review, before it can reach a deploy.
 */

// Python's built-ins, as of 3.12. Hard-coded: the test must not depend on a Python install.
const PY_BUILTINS = new Set(`abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr
  classmethod compile complex copyright credits delattr dict dir divmod enumerate eval exec exit filter float
  format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len license
  list locals map max memoryview min next object oct open ord pow print property quit range repr reversed round
  set setattr slice sorted staticmethod str sum super tuple type vars zip`.split(/\s+/).filter(Boolean));

// Tinybird's typed parameter helpers: the first argument is the parameter's name.
const TYPED = 'String|Int|Int8|Int16|Int32|Int64|Int128|Int256|UInt8|UInt16|UInt32|UInt64|UInt128|UInt256|Float32|Float64|Date|DateTime|DateTime64|Boolean|Array|column|columns|symbol';

function pipeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return pipeFiles(p);
    return e.name.endsWith('.pipe') ? [p] : [];
  });
}

/** Parameter names a pipe's template reads. */
function paramNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const m of source.matchAll(/defined\(\s*(\w+)\s*\)/g)) names.add(m[1]);
  for (const m of source.matchAll(new RegExp(`\\b(?:${TYPED})\\(\\s*(\\w+)`, 'g'))) names.add(m[1]);
  for (const m of source.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) names.add(m[1]);
  for (const m of source.matchAll(/\{%[^%]*?\b(\w+)\s*(?:==|!=|\bin\b)/g)) names.add(m[1]);
  return names;
}

describe('tinybird pipes', () => {
  const root = path.resolve(import.meta.dirname, '../../../../tinybird');
  const files = pipeFiles(root);

  it('finds the pipes', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('name no template parameter after a Python built-in', () => {
    const bad = files.flatMap((f) =>
      [...paramNames(readFileSync(f, 'utf8'))]
        .filter((n) => PY_BUILTINS.has(n))
        .map((n) => `${path.relative(root, f)}: ${n}`),
    );
    expect(bad).toEqual([]);
  });

  it('would have caught dir', () => {
    const names = paramNames("{% if defined(dir) and dir == 'asc' %} ASC {% end %}");
    expect([...names].filter((n) => PY_BUILTINS.has(n))).toEqual(['dir']);
  });
});
