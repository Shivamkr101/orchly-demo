/**
 * How every list pages: `limit` and `cursor` in, `next_cursor` out. A page is "the next N rows after
 * this unique key", so rows written while someone pages never cause skips or repeats, and page 500
 * costs what page 1 costs. The cursor carries a fingerprint of its request: sent with another sort or
 * filter it would silently skip rows, so it is refused.
 */
import { createHash } from 'node:crypto';
import { OpError } from './types';

function fingerprint(bound: unknown): string {
  return createHash('sha256').update(JSON.stringify(bound ?? null)).digest('base64url').slice(0, 12);
}

/** The cursor to the rows after `key`, for the request `bound` describes. */
export function encodeCursor(key: string[], bound: unknown): string {
  return Buffer.from(JSON.stringify({ v: 1, f: fingerprint(bound), k: key })).toString('base64url');
}

/** The key a cursor carries, or null without one. Refuses a malformed cursor or one from another request. */
export function decodeCursor(cursor: string | null | undefined, bound: unknown, keyLength: number): string[] | null {
  if (!cursor) return null;
  const invalid = () => new OpError('validation_error', 'That cursor is not valid.', undefined, 'Pass next_cursor from the previous page unchanged, with every other parameter unchanged.');
  let p: { v?: unknown; f?: unknown; k?: unknown };
  try {
    p = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (p?.v !== 1 || !Array.isArray(p.k) || p.k.length !== keyLength || !p.k.every((x) => typeof x === 'string')) throw invalid();
  if (p.f !== fingerprint(bound)) {
    throw new OpError('validation_error', 'That cursor belongs to a different request.', undefined, 'Keep every parameter the same while paging, or start again without a cursor.');
  }
  return p.k as string[];
}

export interface Page<T> {
  rows: T[];
  next_cursor: string | null;
}

/** One page from `limit + 1` rows: the rows served and the cursor to the next page. */
export function pageOf<T>(rows: T[], limit: number, keyOf: (row: T) => string[], bound: unknown): Page<T> {
  const more = rows.length > limit;
  const served = more ? rows.slice(0, limit) : rows;
  const last = served[served.length - 1];
  return { rows: served, next_cursor: more && last ? encodeCursor(keyOf(last), bound) : null };
}

/*
 * Lists ranked outside Postgres (Tinybird pipes, the Site Health ranking) cannot start "after a
 * key", so their cursor carries the position instead. Still bound to the request, so it cannot be
 * replayed against another filter.
 */
export const offsetOf = (cursor: string | null | undefined, bound: unknown): number => {
  const key = decodeCursor(cursor, bound, 1);
  const o = key ? Number(key[0]) : 0;
  if (!Number.isInteger(o) || o < 0) throw new OpError('validation_error', 'That cursor is not valid.', undefined, 'Pass next_cursor from the previous page unchanged.');
  return o;
};

/** One page of a list paged by position: `rows` holds up to `limit + 1` rows starting at `offset`. */
export function offsetPage<T>(rows: T[], offset: number, limit: number, bound: unknown): Page<T> {
  const more = rows.length > limit;
  return { rows: more ? rows.slice(0, limit) : rows, next_cursor: more ? encodeCursor([String(offset + limit)], bound) : null };
}

/** A null sort value inside a cursor key. */
const NULL_KEY = '\u0000null';

/** The (sort value, id) key of a row in a list ordered by `sort` then id. */
export function pgKeyOf(sort: string, idColumn = 'id'): (row: Record<string, unknown>) => string[] {
  return (row) => [row[sort] == null ? NULL_KEY : String(row[sort]), String(row[idColumn])];
}

/** A value inside a PostgREST filter string, quoted so commas and dots in it cannot break the filter. */
const pq = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Order a PostgREST query by `sort` (nulls last) then id, both in `dir`, starting after `key`.
 * Nulls sort last, so past a value come further values, its ties beyond the id, then every null;
 * inside the nulls only the ids beyond.
 */
export function pgKeyset<Q>(query: Q, sort: string, dir: 'asc' | 'desc', key: string[] | null, idColumn = 'id'): Q {
  type B = { order: (c: string, o: object) => B; or: (f: string) => B; is: (c: string, v: null) => B; lt: (c: string, v: string) => B; gt: (c: string, v: string) => B };
  const asc = dir === 'asc';
  let q = (query as unknown as B).order(sort, { ascending: asc, nullsFirst: false });
  if (sort !== idColumn) q = q.order(idColumn, { ascending: asc });
  if (key) {
    const [v, id] = key;
    const beyond = asc ? 'gt' : 'lt';
    if (sort === idColumn) q = q[beyond](idColumn, id);
    else if (v === NULL_KEY) q = q.is(sort, null)[beyond](idColumn, id);
    else q = q.or(`${sort}.${beyond}.${pq(v)},and(${sort}.eq.${pq(v)},${idColumn}.${beyond}.${pq(id)}),${sort}.is.null`);
  }
  return q as unknown as Q;
}
