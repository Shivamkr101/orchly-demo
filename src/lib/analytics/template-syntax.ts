/**
 * The syntax half of Tinybird's template language: values, the expression and template ASTs, and
 * the parsers that build them. Rendering and the typed parameter functions are in template.ts.
 */
import { PipeTemplateError } from './errors';
// Values
/**
 * A rendered SQL fragment (an escaped literal, a typed number or an identifier). `value` is what the
 * fragment compares as in a condition: Tinybird's typed numbers are Python ints and floats.
 */
export class SqlFragment {
  constructor(
    readonly sql: string,
    readonly value: bigint | number | string,
  ) {}
}

/** A Python value: None, bool, int (bigint), float (number), str, tuple/list, or a SQL fragment. */
export type PyValue = null | boolean | bigint | number | string | PyValue[] | SqlFragment;

// AST
export type Expr =
  | { k: 'name'; name: string }
  | { k: 'const'; value: PyValue }
  | { k: 'seq'; items: Expr[] }
  | { k: 'call'; fn: string; args: Expr[]; kwargs: Record<string, Expr> }
  | { k: 'not'; e: Expr }
  | { k: 'neg'; e: Expr }
  | { k: 'and' | 'or'; l: Expr; r: Expr }
  | { k: 'cmp'; first: Expr; ops: { op: CmpOp; right: Expr }[] }
  | { k: 'bin'; op: '+' | '-'; l: Expr; r: Expr }
  | { k: 'ifelse'; cond: Expr; then: Expr; else: Expr };

export type CmpOp = '==' | '!=' | '<' | '>' | '<=' | '>=' | 'in' | 'not in' | 'is' | 'is not';

export type TemplateNode =
  | { t: 'text'; text: string }
  | { t: 'out'; expr: Expr; src: string }
  | { t: 'if'; branches: { cond: Expr; body: TemplateNode[] }[]; otherwise: TemplateNode[] }
  | { t: 'set'; name: string; expr: Expr };

// Expression parser
type Tok = { k: 'name' | 'num' | 'str' | 'op'; v: string; value?: PyValue };

function tokenize(src: string, fail: (m: string) => never): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const rest = src.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/))) {
      out.push({ k: 'name', v: m[0] });
      i += m[0].length;
    } else if ((m = rest.match(/^(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/))) {
      const text = m[0];
      const isFloat = /[.eE]/.test(text);
      out.push({ k: 'num', v: text, value: isFloat ? Number(text) : BigInt(text) });
      i += text.length;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      let s = '';
      for (; j < src.length && src[j] !== c; j++) {
        if (src[j] === '\\') {
          const e = src[++j];
          const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', "'": "'", '"': '"' };
          s += e in map ? map[e] : `\\${e}`;
        } else s += src[j];
      }
      if (j >= src.length) fail(`unterminated string in {{ ${src} }}`);
      out.push({ k: 'str', v: s, value: s });
      i = j + 1;
    } else if ((m = rest.match(/^(==|!=|<=|>=|[<>()[\],=+-])/))) {
      out.push({ k: 'op', v: m[0] });
      i += m[0].length;
    } else {
      fail(`unsupported character '${c}' in template expression '${src}'`);
    }
  }
  return out;
}

class ExprParser {
  private i = 0;
  constructor(
    private readonly toks: Tok[],
    private readonly fail: (m: string) => never,
  ) {}

  private peek(off = 0): Tok | undefined {
    return this.toks[this.i + off];
  }
  private isOp(v: string, off = 0): boolean {
    const t = this.peek(off);
    return !!t && t.k === 'op' && t.v === v;
  }
  private isWord(v: string, off = 0): boolean {
    const t = this.peek(off);
    return !!t && t.k === 'name' && t.v === v;
  }
  private expectOp(v: string): void {
    if (!this.isOp(v)) this.fail(`expected '${v}' in template expression`);
    this.i++;
  }
  done(): boolean {
    return this.i >= this.toks.length;
  }
  name(): string {
    const t = this.peek();
    if (!t || t.k !== 'name') this.fail('expected a name');
    this.i++;
    return t.v;
  }
  op(v: string): void {
    this.expectOp(v);
  }

  expr(): Expr {
    const body = this.or();
    if (this.isWord('if')) {
      this.i++;
      const cond = this.or();
      if (!this.isWord('else')) this.fail("conditional expression without 'else'");
      this.i++;
      return { k: 'ifelse', cond, then: body, else: this.expr() };
    }
    return body;
  }
  private or(): Expr {
    let l = this.and();
    while (this.isWord('or')) { this.i++; l = { k: 'or', l, r: this.and() }; }
    return l;
  }
  private and(): Expr {
    let l = this.not();
    while (this.isWord('and')) { this.i++; l = { k: 'and', l, r: this.not() }; }
    return l;
  }
  private not(): Expr {
    if (this.isWord('not')) { this.i++; return { k: 'not', e: this.not() }; }
    return this.cmp();
  }
  private cmp(): Expr {
    const first = this.additive();
    const ops: { op: CmpOp; right: Expr }[] = [];
    for (;;) {
      let op: CmpOp | null = null;
      const t = this.peek();
      if (t?.k === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(t.v)) { op = t.v as CmpOp; this.i++; }
      else if (this.isWord('in')) { op = 'in'; this.i++; }
      else if (this.isWord('not') && this.isWord('in', 1)) { op = 'not in'; this.i += 2; }
      else if (this.isWord('is') && this.isWord('not', 1)) { op = 'is not'; this.i += 2; }
      else if (this.isWord('is')) { op = 'is'; this.i++; }
      if (!op) break;
      ops.push({ op, right: this.additive() });
    }
    return ops.length ? { k: 'cmp', first, ops } : first;
  }
  private additive(): Expr {
    let l = this.unary();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.peek()!.v as '+' | '-';
      this.i++;
      l = { k: 'bin', op, l, r: this.unary() };
    }
    return l;
  }
  private unary(): Expr {
    if (this.isOp('-')) { this.i++; return { k: 'neg', e: this.unary() }; }
    if (this.isOp('+')) { this.i++; return this.unary(); }
    return this.primary();
  }
  private primary(): Expr {
    const t = this.peek();
    if (!t) this.fail('unexpected end of template expression');
    this.i++;
    if (t.k === 'num' || t.k === 'str') return { k: 'const', value: t.value ?? null };
    if (t.k === 'name') {
      if (t.v === 'True') return { k: 'const', value: true };
      if (t.v === 'False') return { k: 'const', value: false };
      if (t.v === 'None') return { k: 'const', value: null };
      if (this.isOp('(')) return this.call(t.v);
      if (this.isOp('[')) this.fail(`attribute or index access on '${t.v}' is not supported`);
      return { k: 'name', name: t.v };
    }
    if (t.v === '(' || t.v === '[') {
      const close = t.v === '(' ? ')' : ']';
      const items: Expr[] = [];
      let comma = false;
      while (!this.isOp(close)) {
        items.push(this.expr());
        if (this.isOp(',')) { this.i++; comma = true; } else break;
      }
      this.expectOp(close);
      if (t.v === '(' && items.length === 1 && !comma) return items[0];
      return { k: 'seq', items };
    }
    this.fail(`unexpected '${t.v}' in template expression`);
  }
  private call(fn: string): Expr {
    this.expectOp('(');
    const args: Expr[] = [];
    const kwargs: Record<string, Expr> = {};
    while (!this.isOp(')')) {
      if (this.peek()?.k === 'name' && this.isOp('=', 1)) {
        const key = this.name();
        this.i++;
        kwargs[key] = this.expr();
      } else {
        if (Object.keys(kwargs).length) this.fail(`positional argument after keyword argument in ${fn}()`);
        args.push(this.expr());
      }
      if (this.isOp(',')) this.i++;
      else break;
    }
    this.expectOp(')');
    return { k: 'call', fn, args, kwargs };
  }
}

function parseExpr(src: string, fail: (m: string) => never): Expr {
  const p = new ExprParser(tokenize(src, fail), fail);
  const e = p.expr();
  if (!p.done()) fail(`unexpected trailing tokens in '${src}'`);
  return e;
}

// Template parser
/** Parse a node's template (the SQL after its leading `%`). */
export function parseTemplate(src: string, pipe: string): TemplateNode[] {
  const fail: (m: string) => never = (m) => {
    throw new PipeTemplateError(pipe, m);
  };
  type IfNode = Extract<TemplateNode, { t: 'if' }>;
  const root: TemplateNode[] = [];
  const stack: { node: IfNode; inElse: boolean }[] = [];
  const target = (): TemplateNode[] => {
    const f = stack[stack.length - 1];
    if (!f) return root;
    return f.inElse ? f.node.otherwise : f.node.branches[f.node.branches.length - 1].body;
  };

  let i = 0;
  while (i < src.length) {
    const open = src.slice(i).search(/\{[{%#]/);
    if (open < 0) { target().push({ t: 'text', text: src.slice(i) }); break; }
    if (open > 0) target().push({ t: 'text', text: src.slice(i, i + open) });
    const start = i + open;
    const kind = src[start + 1];
    if (kind === '#') fail('template comments {# #} are not supported');
    const closeTok = kind === '{' ? '}}' : '%}';
    const end = src.indexOf(closeTok, start + 2);
    if (end < 0) fail(`unclosed ${kind === '{' ? '{{' : '{%'} at offset ${start}`);
    const inner = src.slice(start + 2, end);
    if (inner.startsWith('!')) fail('escaped template blocks {{! / {%! are not supported');
    i = end + 2;

    if (kind === '{') {
      target().push({ t: 'out', expr: parseExpr(inner.trim(), fail), src: inner.trim() });
      continue;
    }
    const stmt = inner.trim();
    const word = stmt.match(/^\w+/)?.[0] ?? '';
    const rest = stmt.slice(word.length).trim();
    if (word === 'if') {
      const node: IfNode = { t: 'if', branches: [{ cond: parseExpr(rest, fail), body: [] }], otherwise: [] };
      target().push(node);
      stack.push({ node, inElse: false });
    } else if (word === 'elif' || word === 'else') {
      const f = stack[stack.length - 1];
      if (!f || f.inElse) fail(`{% ${word} %} outside an if`);
      if (word === 'elif') f.node.branches.push({ cond: parseExpr(rest, fail), body: [] });
      else f.inElse = true;
    } else if (word === 'end') {
      if (!stack.pop()) fail('{% end %} without an open block');
    } else if (word === 'set') {
      const m = rest.match(/^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]+)$/);
      if (!m) fail(`unsupported set statement '{% ${stmt} %}'`);
      target().push({ t: 'set', name: m[1], expr: parseExpr(m[2], fail) });
    } else {
      fail(`unsupported template statement '{% ${stmt} %}'`);
    }
  }
  if (stack.length) fail('missing {% end %}');
  walkExprs(root, (e) => checkCall(e, fail));
  return root;
}

/** Calls every expression in the template, in source order. */
export function walkExprs(nodes: TemplateNode[], fn: (e: Expr) => void): void {
  const visit = (e: Expr): void => {
    fn(e);
    switch (e.k) {
      case 'seq': e.items.forEach(visit); break;
      case 'call': e.args.forEach(visit); Object.values(e.kwargs).forEach(visit); break;
      case 'not': case 'neg': visit(e.e); break;
      case 'and': case 'or': case 'bin': visit(e.l); visit(e.r); break;
      case 'cmp': visit(e.first); e.ops.forEach((o) => visit(o.right)); break;
      case 'ifelse': visit(e.cond); visit(e.then); visit(e.else); break;
    }
  };
  for (const n of nodes) {
    if (n.t === 'out') visit(n.expr);
    else if (n.t === 'set') visit(n.expr);
    else if (n.t === 'if') {
      for (const b of n.branches) { visit(b.cond); walkExprs(b.body, fn); }
      walkExprs(n.otherwise, fn);
    }
  }
}

// Template functions

export const INT_BITS: Record<string, { bits: number; signed: boolean }> = {
  Int8: { bits: 8, signed: true }, Int16: { bits: 16, signed: true }, Int32: { bits: 32, signed: true },
  Int64: { bits: 64, signed: true }, Int128: { bits: 128, signed: true }, Int256: { bits: 256, signed: true },
  UInt8: { bits: 8, signed: false }, UInt16: { bits: 16, signed: false }, UInt32: { bits: 32, signed: false },
  UInt64: { bits: 64, signed: false }, UInt128: { bits: 128, signed: false }, UInt256: { bits: 256, signed: false },
};

export const SCALAR_TYPES = ['String', 'Boolean', 'Date', 'DateTime', 'DateTime64', 'Float32', 'Float64', 'Int', 'Integer', ...Object.keys(INT_BITS)];
const TEMPLATE_FUNCTIONS = new Set([...SCALAR_TYPES, 'bool', 'Array', 'defined', 'column', 'table']);

function checkCall(e: Expr, fail: (m: string) => never): void {
  if (e.k !== 'call') return;
  if (!TEMPLATE_FUNCTIONS.has(e.fn)) fail(`unsupported template function ${e.fn}()`);
  if (e.fn === 'table' && (e.args.length !== 1 || e.args[0].k !== 'const' || typeof e.args[0].value !== 'string')) {
    fail('table() takes one string literal');
  }
  const allowed = new Set(['default', 'required', 'description', 'enum', 'example', 'format', 'defined']);
  for (const k of Object.keys(e.kwargs)) if (!allowed.has(k)) fail(`unsupported keyword ${k}= in ${e.fn}()`);
}
