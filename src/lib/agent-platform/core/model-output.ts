/**
 * A tool result as the model reads it (`toModelOutput`): every value kept, written compactly. Results
 * are re-read on every later step, and JSON repeats each field name per row; TOON tables are about a
 * third smaller for lists. Only float noise is shortened. The screen and stored message keep the
 * original, and the shorter of table or compact JSON wins, so long text never grows.
 */
import { encode } from '@toon-format/toon';
import { sortKeysDeep } from './canonical';

/** Floating-point noise off, precision kept: 2 decimals from 1 up, 4 significant digits below 1. */
function tidyNumber(n: number): number {
  if (Number.isInteger(n) || !Number.isFinite(n)) return n;
  if (Math.abs(n) >= 1) return Math.round(n * 100) / 100;
  return Number(n.toPrecision(4));
}

const isPlain = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

function tidy(v: unknown, rowField = false): unknown {
  if (typeof v === 'number') return tidyNumber(v);
  if (Array.isArray(v)) {
    /*
     * A field of a table row holding a short list of plain values becomes one cell
     * ("chatgpt; gemini"); otherwise the whole list of rows falls back to repeating every field name.
     */
    if (rowField && v.length <= 20 && v.every((x) => isPlain(x) && !(typeof x === 'string' && x.includes(';')))) {
      return v.map((x) => (typeof x === 'number' ? tidyNumber(x) : x)).join('; ');
    }
    const isTable = v.length > 1 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x));
    return v.map((x) => (isTable ? tidyObject(x as Record<string, unknown>, true) : tidy(x)));
  }
  if (v && typeof v === 'object') return tidyObject(v as Record<string, unknown>, false);
  return v;
}

function tidyObject(o: Record<string, unknown>, isRow: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = tidy(x, isRow);
  return out;
}

/** The result as text for the model. */
export function encodeForModel(output: unknown): string {
  // Keys sorted first: the stored copy comes back from Postgres jsonb in another order, and the
  // text must be identical either way or a reloaded conversation stops matching the cache.
  const value = tidy(sortKeysDeep(output));
  const json = JSON.stringify(value) ?? 'null';
  let table: string;
  try {
    table = encode(value as Parameters<typeof encode>[0]);
  } catch {
    return json;
  }
  return table.length < json.length ? table : json;
}
