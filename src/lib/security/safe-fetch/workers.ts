/**
 * Cloudflare Workers transport. A Worker cannot pin the address its fetch connects to, so instead:
 * the host is resolved over DNS-over-HTTPS before every hop and refused if any answer is private;
 * Cloudflare refuses fetches to raw IPs (error 1003); and a Worker has no metadata service or private
 * network behind it. The gap, a name rebound between check and connect, reaches nothing.
 */
import type { Hop, Transport, Vet } from './transport';

export function workersTransport(): Transport {
  return {
    async send(hop: Hop, vet: Vet) {
      await vet(hop.url.hostname);
      return fetch(hop.url, {
        method: hop.method,
        headers: hop.headers,
        body: hop.body as BodyInit | null | undefined,
        redirect: 'manual',
        signal: hop.signal,
      });
    },
  };
}
