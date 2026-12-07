import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/types/database';

/** A Supabase client typed with the generated schema. Pass this, never a bare SupabaseClient. */
export type Db = SupabaseClient<Database>;

/** A JSON object column's value. */
export type JsonObject = { [key: string]: Json | undefined };

/**
 * A value for a JSON column. Our column shapes are interfaces of plain data (strings, numbers,
 * arrays, objects), but TypeScript will not assign an interface to an index-signature type such as
 * Json, so the conversion is stated here once instead of at every write.
 */
export function toJson<T extends readonly unknown[]>(value: T): Json[];
export function toJson<T extends object>(value: T): JsonObject;
export function toJson<T>(value: T): Json;
export function toJson(value: unknown): Json {
  return value as Json;
}

/** A JSON column read back as the shape this code wrote into it. */
export function fromJson<T>(value: Json | null | undefined): T {
  return value as unknown as T;
}

/**
 * NULL for a SQL function argument. The generated argument types cannot say that an argument may be
 * NULL, so passing null to one that takes it (with no default to omit it for) needs this.
 */
export const sqlNull = null as unknown as never;
