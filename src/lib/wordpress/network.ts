/**
 * Orchly's servers fetch URLs that WordPress sites report about themselves. Those must never point
 * into a private network, or a key holder could aim Orchly at internal infrastructure.
 *
 * The rules live in src/lib/security/safe-fetch/addresses.ts; this module keeps the WordPress-specific
 * development escape hatch (Docker WordPress is always on a private address).
 */
import { assertPublicUrl as assertPublic, isBlockedAddress } from '@/lib/security/safe-fetch';

export function isPrivateAddress(ip: string): boolean {
  return isBlockedAddress(ip);
}

/** Local development talks to WordPress in Docker, which is always a private address. */
export function privateHostsAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.WORDPRESS_ALLOW_PRIVATE_HOSTS === '1';
}

export async function assertPublicUrl(url: string): Promise<void> {
  await assertPublic(url, privateHostsAllowed());
}
