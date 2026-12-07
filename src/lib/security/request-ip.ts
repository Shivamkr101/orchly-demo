/**
 * The caller's address: x-real-ip, which Vercel and most reverse proxies set to the client, else the
 * first x-forwarded-for hop. Only as trustworthy as the proxy in front of the app; use it for rate
 * limits and records, never for authorization.
 */
export function requestIp(headers: Pick<Headers, 'get'>): string | null {
  return headers.get('x-real-ip')?.trim() || headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
}
