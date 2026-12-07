// Query strings carry only text. An operation's or tool's schema says `limit: number`,
// `enabled: boolean`, `ids: string[]`, so values from a query string are converted to the type the
// schema expects before validation. JSON bodies already carry types and pass through untouched.
import { z } from 'zod';

function base(t: z.ZodTypeAny): z.ZodTypeAny {
  let cur: z.ZodTypeAny = t;
  for (;;) {
    if (cur instanceof z.ZodOptional || cur instanceof z.ZodNullable) cur = cur.unwrap();
    else if (cur instanceof z.ZodDefault) cur = cur._def.innerType;
    else if (cur instanceof z.ZodEffects) cur = cur.innerType();
    else return cur;
  }
}

function convert(t: z.ZodTypeAny, v: string): unknown {
  const b = base(t);
  if (b instanceof z.ZodNumber) return v.trim() === '' || Number.isNaN(Number(v)) ? v : Number(v);
  if (b instanceof z.ZodBoolean) return v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v;
  if (b instanceof z.ZodArray) {
    // A JSON array in the query string, or a comma-separated list.
    if (v.trim().startsWith('[')) {
      try { return JSON.parse(v); } catch { /* fall through */ }
    }
    return v.split(',').map((s) => s.trim()).filter(Boolean).map((s) => convert(b.element, s));
  }
  if (b instanceof z.ZodObject && v.trim().startsWith('{')) {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
}

/** Convert string query values to the types `schema` declares. Unknown keys are left as they are. */
export function coerceQuery(schema: z.ZodTypeAny, input: Record<string, unknown>): Record<string, unknown> {
  const obj = base(schema);
  if (!(obj instanceof z.ZodObject)) return input;
  const shape = obj.shape as Record<string, z.ZodTypeAny>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) out[k] = typeof v === 'string' && shape[k] ? convert(shape[k], v) : v;
  return out;
}
