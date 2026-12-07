/**
 * Tinybird's SQL template language, as the .pipe files in tinybird/ use it: `{{ expr }}`,
 * `{% if %}/{% elif %}/{% else %}/{% end %}`, `{% set %}`, the typed parameter functions,
 * `defined()`, `column()` and `table()`. Expressions follow Python semantics because Tinybird
 * evaluates them as Python. Anything else fails with a PipeTemplateError naming the pipe.
 */
import { PipeParamError, PipeTemplateError } from './errors';
import { INT_BITS, SCALAR_TYPES, SqlFragment, walkExprs, type CmpOp, type Expr, type PyValue, type TemplateNode } from './template-syntax';
export { parseTemplate, walkExprs, type PyValue, type TemplateNode } from './template-syntax';

// Python ints are bigints here (the build target predates bigint literals).
const BIG_ZERO = BigInt(0);
const BIG_ONE = BigInt(1);
const BIG_TWO = BigInt(2);

// Typed parameter functions

/** Python's `re.match(r'...$')`: `$` also matches before one trailing newline. */
const INT_RE = /^[+-]?[0-9]+\n?$/;
const UINT_RE = /^[0-9]+\n?$/;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}\n?$/;
const DATETIME_RE = [/^[0-9]{4}.[0-9]{2}.[0-9]{2}(T|\s)[0-9]{2}:[0-9]{2}:[0-9]{2}/, /^[0-9]{2}.[0-9]{2}.[0-9]{4}.[0-9]{1,2}:[0-9]{1,2}:[0-9]{1,2}/];
const DATETIME64_RE = [/^[0-9]{4}.[0-9]{2}.[0-9]{2}(T|\s)[0-9]{2}:[0-9]{2}:[0-9]{2}.[0-9]{3}/, /^[0-9]{2}.[0-9]{2}.[0-9]{4}.[0-9]{1,2}:[0-9]{1,2}:[0-9]{1,2}.[0-9]{1,3}/];
const FLOAT_RE = /^\s*[+-]?(?:(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?|inf|infinity|nan)\s*$/i;

function parseInt(x: string, type: string): bigint | null {
  const spec = INT_BITS[type];
  // UInt128/UInt256 accept a sign like the signed types, then require a non-negative value.
  const re = spec.signed || spec.bits >= 128 ? INT_RE : UINT_RE;
  if (!re.test(x)) return null;
  const v = BigInt(x.trim());
  const half = BIG_TWO ** BigInt(spec.bits - 1);
  const ok = spec.signed ? v >= -half && v < half : v >= BIG_ZERO && v < BIG_TWO ** BigInt(spec.bits);
  return ok ? v : null;
}

function parseFloat(x: string): number | null {
  if (x.includes('_') || !FLOAT_RE.test(x)) return null;
  const t = x.trim().toLowerCase().replace(/^\+/, '');
  if (/^-?(inf|infinity)$/.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  if (/^-?nan$/.test(t)) return NaN;
  return Number(t);
}

/** Whether a value passes Tinybird's validation for `type` (other types accept anything). */
function testValue(type: string, x: string): boolean {
  if (type in INT_BITS) return parseInt(x, type) !== null;
  switch (type) {
    case 'Date': return DATE_RE.test(x);
    case 'DateTime': return DATETIME_RE.some((r) => r.test(x));
    case 'DateTime64': return DATETIME64_RE.some((r) => r.test(x));
    case 'Float32': case 'Float64': return parseFloat(x) !== null;
    default: return true;
  }
}

// Escaping (ClickHouse string literals and identifiers)
const BASE_ESCAPES: Record<string, string> = {
  '\0': '\\0', '\r': '\\r', '\x08': '\\b', '\t': '\\t', '\x1a': '\\z', '\n': '\\n',
  "'": "\\'", '\\': '\\\\', '%': '\\%', '`': '\\`',
};

function mapChars(s: string, table: Record<string, string>): string {
  let out = '';
  for (const c of s) out += table[c] ?? c;
  return out;
}

/** Escape for a value inside `'...'`. Same table as Tinybird's, so values compare identically. */
function escapeStringLiteral(s: string): string {
  return mapChars(s, { ...BASE_ESCAPES, '"': '\\"' });
}

/** Escape for an identifier inside backticks (Tinybird drops double quotes here). */
function escapeIdentifier(s: string): string {
  return mapChars(s, { ...BASE_ESCAPES, '"': '' });
}

/**
 * What Tinybird's Array-parameter preprocessing does to a string element: it renders the value as an
 * escaped literal and reads it back as a Python literal, which keeps `\%`, `` \` `` and `\z` as two
 * characters. Applied once, as Tinybird applies it once per request.
 */
function arrayPreprocessRoundTrip(s: string): string {
  return mapChars(s, { '%': '\\%', '`': '\\`', '\x1a': '\\z' });
}

// Python helpers
/** Python's repr() of a float. */
export function pyFloatRepr(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const [mant, expStr] = x.toExponential().split('e');
  const exp = Number(expStr);
  const sign = x < 0 ? '-' : '';
  const digits = mant.replace('-', '').replace('.', '');
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${m}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }
  if (exp >= 0) return `${sign}${digits.slice(0, exp + 1).padEnd(exp + 1, '0')}.${digits.slice(exp + 1) || '0'}`;
  return `${sign}0.${'0'.repeat(-exp - 1)}${digits}`;
}

function pyStr(v: PyValue): string {
  if (v === null) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return pyFloatRepr(v);
  if (typeof v === 'string') return v;
  if (v instanceof SqlFragment) return v.sql;
  return `[${v.map((x) => (typeof x === 'string' ? `'${x}'` : pyStr(x))).join(', ')}]`;
}

function truthy(v: PyValue): boolean {
  if (v === null || v === false) return false;
  if (v === true) return true;
  if (typeof v === 'bigint') return v !== BIG_ZERO;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v.length > 0;
  if (v instanceof SqlFragment) return typeof v.value === 'string' ? v.sql.length > 0 : truthy(v.value);
  return v.length > 0;
}

function num(v: PyValue): number | bigint | null {
  if (typeof v === 'boolean') return v ? BIG_ONE : BIG_ZERO;
  if (typeof v === 'bigint' || typeof v === 'number') return v;
  if (v instanceof SqlFragment && typeof v.value !== 'string') return v.value;
  return null;
}

function pyEq(a: PyValue, b: PyValue): boolean {
  if (a === null || b === null) return a === b;
  const na = num(a);
  const nb = num(b);
  if (na !== null && nb !== null) return typeof na === typeof nb ? na === nb : Number(na) === Number(nb);
  const sa = a instanceof SqlFragment ? a.sql : a;
  const sb = b instanceof SqlFragment ? b.sql : b;
  if (typeof sa === 'string' && typeof sb === 'string') return sa === sb;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => pyEq(x, b[i]));
  return false;
}

// Evaluation
interface Ctx {
  pipe: string;
  vars: Map<string, PyValue>;
}

function evalExpr(e: Expr, ctx: Ctx): PyValue {
  const fail: (m: string) => never = (m) => {
    throw new PipeTemplateError(ctx.pipe, m);
  };
  switch (e.k) {
    case 'const': return e.value;
    case 'name': return ctx.vars.get(e.name) ?? null;
    case 'seq': return e.items.map((x) => evalExpr(x, ctx));
    case 'not': return !truthy(evalExpr(e.e, ctx));
    case 'neg': {
      const v = num(evalExpr(e.e, ctx));
      if (v === null) fail('unary minus on a non-number');
      return typeof v === 'bigint' ? -v : -(v as number);
    }
    case 'and': { const l = evalExpr(e.l, ctx); return truthy(l) ? evalExpr(e.r, ctx) : l; }
    case 'or': { const l = evalExpr(e.l, ctx); return truthy(l) ? l : evalExpr(e.r, ctx); }
    case 'ifelse': return truthy(evalExpr(e.cond, ctx)) ? evalExpr(e.then, ctx) : evalExpr(e.else, ctx);
    case 'bin': {
      const l = evalExpr(e.l, ctx);
      const r = evalExpr(e.r, ctx);
      if (e.op === '+' && typeof l === 'string' && typeof r === 'string') return l + r;
      const a = num(l);
      const b = num(r);
      if (a === null || b === null) return fail(`unsupported operands for ${e.op}`);
      if (typeof a === 'bigint' && typeof b === 'bigint') return e.op === '+' ? a + b : a - b;
      return e.op === '+' ? Number(a) + Number(b) : Number(a) - Number(b);
    }
    case 'cmp': {
      let left = evalExpr(e.first, ctx);
      for (const { op, right: re } of e.ops) {
        const right = evalExpr(re, ctx);
        if (!compare(op, left, right, fail)) return false;
        left = right;
      }
      return true;
    }
    case 'call': return callFunction(e, ctx);
  }
}

function compare(op: CmpOp, a: PyValue, b: PyValue, fail: (m: string) => never): boolean {
  switch (op) {
    case '==': return pyEq(a, b);
    case '!=': return !pyEq(a, b);
    case 'is': return a === null || b === null || typeof a === 'boolean' ? a === b : fail("'is' only compares with None, True or False");
    case 'is not': return !compare('is', a, b, fail);
    case 'in': case 'not in': {
      let found: boolean;
      if (typeof b === 'string' && typeof a === 'string') found = b.includes(a);
      else if (Array.isArray(b)) found = b.some((x) => pyEq(a, x));
      else return fail(`'${op}' needs a tuple, list or string on the right`);
      return op === 'in' ? found : !found;
    }
    default: {
      const na = num(a);
      const nb = num(b);
      let c: number;
      if (na !== null && nb !== null) c = Number(na) < Number(nb) ? -1 : Number(na) > Number(nb) ? 1 : 0;
      else if (typeof a === 'string' && typeof b === 'string') c = a < b ? -1 : a > b ? 1 : 0;
      else return fail(`cannot order ${pyStr(a)} and ${pyStr(b)}`);
      return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
    }
  }
}

function paramName(e: Expr): string {
  return e.k === 'name' ? e.name : '';
}

function callFunction(e: Extract<Expr, { k: 'call' }>, ctx: Ctx): PyValue {
  const { pipe } = ctx;
  if (e.fn === 'defined') return e.args.length ? evalExpr(e.args[0], ctx) !== null : false;
  const args = e.args.map((a) => evalExpr(a, ctx));
  const kw: Record<string, PyValue> = {};
  for (const [k, v] of Object.entries(e.kwargs)) kw[k] = evalExpr(v, ctx);
  const name = paramName(e.args[0] ?? { k: 'const', value: null }) || e.fn;

  if (e.fn === 'table') return new SqlFragment(escapeIdentifier(String(args[0])), String(args[0]));
  if (e.fn === 'column') {
    let x = args[0] ?? null;
    if (x === null) x = args[1] ?? kw.default ?? null;
    if (x === null) throw new PipeTemplateError(pipe, 'column() needs a default value');
    if (typeof x !== 'string') throw new PipeParamError(pipe, `column() expects a string for ${name}`, [name]);
    const sql = x.split('.').map((s) => `\`${escapeIdentifier(s)}\``).join('.');
    return new SqlFragment(sql, sql);
  }
  if (e.fn === 'Boolean' || e.fn === 'bool') {
    const toBool = (v: PyValue): bigint => {
      if (v === null) return BIG_ZERO;
      if (typeof v === 'string' && (v === '0' || v.toLowerCase() === 'false')) return BIG_ZERO;
      return truthy(v) ? BIG_ONE : BIG_ZERO;
    };
    const x = args[0] ?? null;
    const def = args[1] ?? kw.default ?? null;
    return x === null ? (def === null ? BIG_ZERO : toBool(def)) : toBool(x);
  }
  if (e.fn === 'Array') return arrayFunction(args, kw, name, pipe);
  return scalarFunction(e.fn, args, kw, name, pipe);
}

function missing(pipe: string, name: string): never {
  throw new PipeParamError(pipe, `Required parameter is not defined: ${name}`, [name]);
}

function scalarFunction(fn: string, args: PyValue[], kw: Record<string, PyValue>, name: string, pipe: string): PyValue {
  let x = args[0] ?? null;
  if (x === null) {
    x = args[1] ?? kw.default ?? null;
    if (x === null) {
      const mustBeDefined = 'defined' in kw ? truthy(kw.defined) : true;
      if (mustBeDefined) missing(pipe, name);
      return null;
    }
  }
  if (fn === 'String') return pyStr(x);
  const s = pyStr(x);
  const type = fn === 'Int' || fn === 'Integer' ? 'Int32' : fn;
  if (!testValue(type, s)) throw new PipeParamError(pipe, `Error validating '${s}' to type ${type} (${name})`, [name]);
  if (fn === 'Int' || fn === 'Integer') return BigInt(s.trim());
  if (type in INT_BITS) {
    const v = BigInt(s.trim());
    return new SqlFragment(`to${type}('${v}')`, v);
  }
  if (type === 'Float32' || type === 'Float64') {
    const v = parseFloat(s) as number;
    return new SqlFragment(`to${type}('${pyFloatRepr(v)}')`, v);
  }
  return s;
}

/** One element of an Array() parameter as it appears inside the rendered `[...]`. */
function arrayElement(type: string | null, t: PyValue, name: string, pipe: string): string {
  const s = pyStr(t);
  if (type && (type in INT_BITS || ['Date', 'DateTime', 'DateTime64', 'Float32', 'Float64'].includes(type))) {
    if (!testValue(type, s)) throw new PipeParamError(pipe, `Error validating [${s}] to type ${type} (${name})`, [name]);
    if (type in INT_BITS) return BigInt(s.trim()).toString();
    if (type === 'Float32' || type === 'Float64') return pyFloatRepr(parseFloat(s) as number);
    return `'${escapeStringLiteral(s)}'`;
  }
  if (type === 'Int' || type === 'Integer') {
    if (!testValue('Int32', s)) throw new PipeParamError(pipe, `Error validating [${s}] to type Int32 (${name})`, [name]);
    return BigInt(s.trim()).toString();
  }
  if (type === 'Boolean' || type === 'bool') return s === '0' || s.toLowerCase() === 'false' || s === '' ? '0' : '1';
  return `'${escapeStringLiteral(s)}'`;
}

function arrayFunction(args: PyValue[], kw: Record<string, PyValue>, name: string, pipe: string): PyValue {
  let x = args[0] ?? null;
  const type = args[1] ?? kw._type ?? null;
  if (x === null) {
    x = args[2] ?? kw.default ?? null;
    if (x === null) {
      const mustBeDefined = 'defined' in kw ? truthy(kw.defined) : true;
      if (mustBeDefined) missing(pipe, name);
      return null;
    }
  }
  const items = Array.isArray(x) ? x : pyStr(x).split(',');
  const typeName = typeof type === 'string' ? type : null;
  const sql = `[${items.map((t) => arrayElement(typeName, t, name, pipe)).join(',')}]`;
  return new SqlFragment(sql, sql);
}

/** `{{ expr }}`: what Tinybird writes into the SQL for a value. */
function output(v: PyValue, src: string, pipe: string): string {
  if (v === null) throw new PipeParamError(pipe, `expression "${src.slice(0, 20)}" evaluated to null`);
  if (typeof v === 'string') return `'${escapeStringLiteral(v)}'`;
  if (v instanceof SqlFragment) return v.sql;
  if (Array.isArray(v)) throw new PipeTemplateError(pipe, `expression "${src}" renders a list`);
  return pyStr(v);
}

// Static analysis
export interface TemplateParam {
  name: string;
  /** The type function it is read with first (e.g. `Date`, `Array(String)`), when any. */
  type?: string;
  required: boolean;
  default?: string | number | boolean;
}

function constValue(e: Expr | undefined): string | number | boolean | undefined {
  if (!e) return undefined;
  if (e.k === 'neg' && e.e.k === 'const' && typeof e.e.value !== 'string') return -Number(e.e.value);
  if (e.k !== 'const' || e.value === null || e.value instanceof SqlFragment || Array.isArray(e.value)) return undefined;
  return typeof e.value === 'bigint' ? Number(e.value) : e.value;
}

/** The parameters a template reads, in first-use order, with their type, default and required flag. */
export function templateParams(nodes: TemplateNode[]): TemplateParam[] {
  const assigned = new Set<string>();
  const out = new Map<string, TemplateParam>();
  const visitSets = (ns: TemplateNode[]) => {
    for (const n of ns) {
      if (n.t === 'set') assigned.add(n.name);
      if (n.t === 'if') { n.branches.forEach((b) => visitSets(b.body)); visitSets(n.otherwise); }
    }
  };
  visitSets(nodes);
  const get = (name: string) => {
    let p = out.get(name);
    if (!p) { p = { name, required: false }; out.set(name, p); }
    return p;
  };
  walkExprs(nodes, (e) => {
    if (e.k === 'name' && !assigned.has(e.name)) get(e.name);
    if (e.k !== 'call' || e.args[0]?.k !== 'name' || assigned.has(e.args[0].name)) return;
    if (!SCALAR_TYPES.includes(e.fn) && e.fn !== 'Array' && e.fn !== 'bool') return;
    const p = get(e.args[0].name);
    const isArray = e.fn === 'Array';
    const type = isArray ? `Array(${constValue(e.args[1]) ?? 'String'})` : e.fn;
    p.type ??= type;
    const def = constValue(isArray ? e.args[2] : e.args[1]) ?? constValue(e.kwargs.default);
    if (def !== undefined && p.default === undefined) p.default = def;
    if (constValue(e.kwargs.required) === true) p.required = true;
  });
  return [...out.values()];
}

/**
 * The type Tinybird's parameter preprocessing sees for each name: the first entry of its variable
 * scan, which reads `{{ }}` expressions first (a block's body before its own `{% %}` statement) and
 * takes a name from a statement only while no expression has named it yet. Only an Array type
 * changes anything (the value is split and re-read before rendering).
 */
function preprocessTypes(nodes: TemplateNode[]): Map<string, string> {
  const entries: [string, string][] = [];
  const typed = new Set<string>();

  const exprVars = (root: Expr): Map<string, string> => {
    const vars = new Map<string, string>();
    const visit = (e: Expr, parentIsCall: boolean) => {
      if (e.k === 'name' && !parentIsCall) vars.set(e.name, 'String');
      if (e.k === 'call') {
        const first = e.args[0];
        if (first?.k === 'name') {
          if (e.fn === 'Array') vars.set(first.name, `Array(${constValue(e.args[1]) ?? 'String'})`);
          else if (SCALAR_TYPES.includes(e.fn)) vars.set(first.name, e.fn);
          else if (!vars.has(first.name)) vars.set(first.name, 'String');
        }
        e.args.forEach((a) => visit(a, true));
        Object.values(e.kwargs).forEach((a) => visit(a, true));
        return;
      }
      switch (e.k) {
        case 'seq': e.items.forEach((x) => visit(x, false)); break;
        case 'not': case 'neg': visit(e.e, false); break;
        case 'and': case 'or': case 'bin': visit(e.l, false); visit(e.r, false); break;
        case 'cmp': visit(e.first, false); e.ops.forEach((o) => visit(o.right, false)); break;
        case 'ifelse': visit(e.cond, false); visit(e.then, false); visit(e.else, false); break;
      }
    };
    visit(root, false);
    return vars;
  };
  const statement = (vars: Map<string, string>) => {
    for (const [n, t] of vars) if (!typed.has(n)) entries.push([n, t]);
  };
  const walk = (ns: TemplateNode[]) => {
    for (const n of ns) {
      if (n.t === 'out') {
        for (const [name, t] of exprVars(n.expr)) { typed.add(name); entries.push([name, t]); }
      } else if (n.t === 'set') {
        statement(new Map([[n.name, 'String'], ...exprVars(n.expr)]));
      } else if (n.t === 'if') {
        n.branches.forEach((b, i) => {
          if (i > 0) statement(exprVars(b.cond));
          walk(b.body);
        });
        walk(n.otherwise);
        statement(exprVars(n.branches[0].cond));
      }
    }
  };
  walk(nodes);
  const first = new Map<string, string>();
  for (const [n, t] of entries) if (!first.has(n)) first.set(n, t);
  return first;
}

// Rendering
/**
 * Render a parsed template with request parameters in their wire form (strings, as Tinybird receives
 * them in a query string). Array-typed parameters go through Tinybird's preprocessing first.
 */
export function renderTemplate(nodes: TemplateNode[], params: Record<string, string>, pipe: string): string {
  const vars = new Map<string, PyValue>();
  for (const [k, v] of Object.entries(params)) vars.set(k, v);
  for (const [name, type] of preprocessTypes(nodes)) {
    const m = type.match(/^Array\((\w+)\)$/);
    const raw = params[name];
    if (!m || raw === undefined) continue;
    const items = raw.split(',');
    if (!items.every((t) => testValue(m[1], t))) continue;
    if (m[1] in INT_BITS || m[1] === 'Int' || m[1] === 'Integer') vars.set(name, items.map((t) => BigInt(t.trim())));
    else if (m[1] === 'Float32' || m[1] === 'Float64') vars.set(name, items.map((t) => parseFloat(t) as number));
    else if (m[1] === 'Boolean' || m[1] === 'bool') vars.set(name, items.map((t) => (t === '0' || t.toLowerCase() === 'false' || t === '' ? BIG_ZERO : BIG_ONE)));
    else vars.set(name, items.map(arrayPreprocessRoundTrip));
  }
  const ctx: Ctx = { pipe, vars };
  let sql = '';
  const run = (ns: TemplateNode[]) => {
    for (const n of ns) {
      if (n.t === 'text') sql += n.text;
      else if (n.t === 'out') sql += output(evalExpr(n.expr, ctx), n.src, pipe);
      else if (n.t === 'set') vars.set(n.name, evalExpr(n.expr, ctx));
      else {
        const branch = n.branches.find((b) => truthy(evalExpr(b.cond, ctx)));
        run(branch ? branch.body : n.otherwise);
      }
    }
  };
  run(nodes);
  return sql;
}
