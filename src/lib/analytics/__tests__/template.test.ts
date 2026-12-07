import { describe, expect, it } from 'vitest';
import { PipeParamError, PipeTemplateError } from '../errors';
import { parseTemplate, pyFloatRepr, renderTemplate, templateParams } from '../template';

/*
 * Tinybird's template semantics, pinned case by case. The expected strings are what Tinybird
 * renders for the same input (its CLI renderer and the endpoint API agree on them), so a change here
 * is a change in what ClickHouse would run.
 */
const render = (src: string, params: Record<string, string> = {}) => renderTemplate(parseTemplate(src, 'p'), params, 'p');

describe('typed parameters', () => {
  it('renders strings as escaped literals', () => {
    expect(render('{{String(x)}}', { x: 'acme' })).toBe("'acme'");
    expect(render('{{String(x)}}', { x: "it's" })).toBe("'it\\'s'");
    expect(render('{{String(x)}}', { x: 'a\\b' })).toBe("'a\\\\b'");
    expect(render('{{String(x)}}', { x: '50%_"q"`t`\n' })).toBe("'50\\%_\\\"q\\\"\\`t\\`\\n'");
  });

  it('keeps a hostile value inside its literal', () => {
    const out = render('WHERE a = {{String(x)}}', { x: "x' OR 1=1 --\\" });
    expect(out).toBe("WHERE a = 'x\\' OR 1=1 --\\\\'");
  });

  it('uses the default, then raises for a missing value without one', () => {
    expect(render("{{String(x, 'd')}}")).toBe("'d'");
    expect(render("{{Int32(n, 50)}}")).toBe("toInt32('50')");
    expect(() => render('{{String(x)}}')).toThrow(PipeParamError);
    expect(() => render('{{Date(d, required=True)}}')).toThrow(/Required parameter/);
  });

  it('renders integers through a typed cast and validates their range', () => {
    expect(render('{{Int32(n)}}', { n: '007' })).toBe("toInt32('7')");
    expect(render('{{UInt64(n)}}', { n: '18446744073709551615' })).toBe("toUInt64('18446744073709551615')");
    expect(() => render('{{UInt8(n)}}', { n: '256' })).toThrow(/UInt8/);
    expect(() => render('{{Int32(n)}}', { n: '1; DROP' })).toThrow(PipeParamError);
    expect(() => render('{{UInt64(n)}}', { n: '-1' })).toThrow(PipeParamError);
  });

  it('renders floats with Python repr', () => {
    expect(render('{{Float32(f)}}', { f: '2' })).toBe("toFloat32('2.0')");
    expect(render('{{Float64(f)}}', { f: '0.00001' })).toBe("toFloat64('1e-05')");
    expect(pyFloatRepr(1e16)).toBe('1e+16');
    expect(pyFloatRepr(1234.5)).toBe('1234.5');
    expect(pyFloatRepr(0.0001)).toBe('0.0001');
    expect(() => render('{{Float32(f)}}', { f: '1_0' })).toThrow(PipeParamError);
  });

  it('validates dates by shape only, like Tinybird', () => {
    expect(render('{{Date(d)}}', { d: '2026-01-31' })).toBe("'2026-01-31'");
    expect(() => render('{{Date(d)}}', { d: '2026-1-31' })).toThrow(PipeParamError);
    expect(() => render('{{Date(d)}}', { d: "2026-01-31' OR 1" })).toThrow(PipeParamError);
    expect(render('{{DateTime(t)}}', { t: '2026-01-31 10:00:00' })).toBe("'2026-01-31 10:00:00'");
  });

  it('renders arrays element by element', () => {
    expect(render("{{Array(ids, 'String')}}", { ids: 'a,b' })).toBe("['a','b']");
    expect(render("{{Array(ids, 'String')}}", { ids: '' })).toBe("['']");
    expect(render("{{Array(ids, 'String', 'z')}}")).toBe("['z']");
    expect(render("{{Array(ns, 'UInt64')}}", { ns: '1,2' })).toBe('[1,2]');
    expect(render("{{Array(fs, 'Float64')}}", { fs: '1,0.5' })).toBe('[1.0,0.5]');
    expect(() => render("{{Array(ns, 'Int32')}}", { ns: '1,x' })).toThrow(PipeParamError);
  });

  it('escapes Array string elements the way Tinybird preprocesses them', () => {
    // Tinybird parses an Array param once before rendering, which keeps `\%` as two characters.
    expect(render("{{Array(ids, 'String')}}", { ids: "it's,50%" })).toBe("['it\\'s','50\\\\\\%']");
    // Not when a statement names the parameter before any expression types it.
    expect(render("{% if defined(ids) %}1{% end %} {{Array(ids, 'String')}}", { ids: '50%' })).toBe("1 ['50\\%']");
  });

  it('quotes identifiers and passes table names through', () => {
    expect(render("{{column(c, 'page')}}")).toBe('`page`');
    expect(render("{{column(c, 'page')}}", { c: 'a`b.c' })).toBe('`a\\`b`.`c`');
    expect(render("FROM {{table('gsc_facts')}}")).toBe('FROM gsc_facts');
    expect(() => parseTemplate('{{table(t)}}', 'p')).toThrow(PipeTemplateError);
  });
});

describe('control flow', () => {
  it('branches on defined() and Python comparisons', () => {
    const src = "{% if defined(g) and g == 'month' %}M{% elif defined(g) and g == 'week' %}W{% else %}D{% end %}";
    expect(render(src)).toBe('D');
    expect(render(src, { g: 'week' })).toBe('W');
    expect(render(src, { g: 'month' })).toBe('M');
  });

  it('compares the raw string, so a query-string 1 is not the integer 1', () => {
    expect(render('{% if grouped == 1 %}Y{% else %}N{% end %}', { grouped: '1' })).toBe('N');
    expect(render("{% if grouped == '1' %}Y{% else %}N{% end %}", { grouped: '1' })).toBe('Y');
  });

  it('evaluates set, in, not and the conditional expression', () => {
    const src = "{% set dim = d if defined(d) and d in ('page', 'country') else 'device' %}{% if not defined(q) %}{{String(dim)}}{% end %}";
    expect(render(src)).toBe("'device'");
    expect(render(src, { d: 'page' })).toBe("'page'");
    expect(render(src, { d: 'query' })).toBe("'device'");
    expect(render(src, { d: 'page', q: 'x' })).toBe('');
    expect(render('{% set f = defined(a) or defined(b) %}{% if f %}F{% end %}', { b: '1' })).toBe('F');
  });

  it('fails loudly on syntax it does not implement', () => {
    expect(() => parseTemplate('{% for x in y %}{% end %}', 'p')).toThrow(/unsupported template statement/);
    expect(() => parseTemplate('{{sql_and(a=1)}}', 'p')).toThrow(/unsupported template function sql_and/);
    expect(() => parseTemplate('{# c #}', 'p')).toThrow(PipeTemplateError);
    expect(() => parseTemplate('{% if x %}', 'p')).toThrow(/missing \{% end %\}/);
  });
});

describe('templateParams', () => {
  it('lists parameters with type, default and required', () => {
    const params = templateParams(
      parseTemplate("{{String(w, '0', required=True)}} {% if defined(p) %}{{Array(p, 'String')}}{% end %} {{Int32(limit, 50)}} {% set s = 1 %}", 'p'),
    );
    expect(params).toEqual([
      { name: 'w', type: 'String', required: true, default: '0' },
      { name: 'p', type: 'Array(String)', required: false },
      { name: 'limit', type: 'Int32', required: false, default: 50 },
    ]);
  });
});
