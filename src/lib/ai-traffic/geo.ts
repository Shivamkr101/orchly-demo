/**
 * The country of a tracked visit, from geo the CDN already resolved: the tracker forwards it (the
 * Cloudflare Worker, the Vercel middleware and the WordPress plugin each read their platform's
 * header), or it is on this request. A visitor's IP is never sent to a lookup service: without a
 * CDN header the country is simply unknown.
 */
import { normalizeCountryName } from './countries'

/** Cloudflare, Vercel and Netlify resolve geo at the edge and put the ISO code in a request header. */
export function countryFromHeaders(headers: Headers): string | null {
  const code =
    headers.get('cf-ipcountry') ??
    headers.get('x-vercel-ip-country') ??
    headers.get('x-nf-client-connection-ip-country')

  // 'XX' is Cloudflare's "unknown", and 'T1' is Tor. Neither is a country.
  if (!code || code === 'XX' || code === 'T1') return null
  return normalizeCountryName(code)
}
