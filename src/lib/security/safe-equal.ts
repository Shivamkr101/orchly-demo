import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time string comparison for secrets. Both sides are hashed first so the comparison takes
 * the same time whatever the lengths, and an empty or missing value never matches.
 */
export function safeEqual(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
