/** The message of a caught value, which may not be an Error. */
export function errorMessage(e: unknown, fallback = 'Unknown error'): string {
  if (e instanceof Error) return e.message || fallback;
  if (typeof e === 'string') return e || fallback;
  return fallback;
}

/**
 * The `message` of any thrown value that has one, including Supabase errors, which are plain objects
 * rather than Error instances. Undefined when there is none.
 */
export function messageOf(e: unknown): string | undefined {
  return e && typeof e === 'object' && 'message' in e ? String(e.message) : undefined;
}
