/**
 * Literal builders for SQL we hand Tinybird ourselves (/v0/sql reads, delete_condition). Those run
 * with the admin token, so a value that escapes its literal can read or delete any tenant's rows.
 * ClickHouse treats backslash as an escape, so doubling quotes alone is not enough (`\'` would end
 * the literal): backslash is escaped first, then the quote. Pipes take parameters and never need these.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A quoted ClickHouse string literal for any value. */
export function sqlStr(value: string): string {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** A quoted UUID literal; throws on anything that is not UUID-shaped. */
export function sqlUuid(value: string): string {
  if (!UUID_RE.test(String(value))) throw new Error('Invalid UUID in Tinybird SQL');
  return `'${value}'`;
}

