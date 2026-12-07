import type { Json } from '@/types/database';

/**
 * Hand a typed value to a jsonb column.
 *
 * TypeScript interfaces carry no index signature, so a plain-data interface (RunState, DnsPreflight,
 * a config object) is not assignable to `Json` even though it serialises to JSON exactly. This is the
 * one place that bridge is declared. Only pass plain data: no Dates, Maps, Sets, class instances or
 * functions, which JSON.stringify would drop or mangle.
 *
 * A value that cannot be null comes back as non-null Json, because NOT NULL jsonb columns are typed
 * NonNullable<Json> and a state object or a parts array is never null.
 */
export function toJson<T>(value: T): null extends T ? Json : undefined extends T ? Json : NonNullable<Json> {
  return value as unknown as never;
}

/**
 * Read a jsonb column as the shape the app writes into it. The database does not enforce that
 * shape, so callers should still treat every field as possibly missing.
 */
export function fromJson<T>(value: Json | null | undefined): T | null {
  return (value ?? null) as T | null;
}
