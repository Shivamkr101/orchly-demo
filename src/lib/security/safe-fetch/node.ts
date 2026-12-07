/**
 * Node transport. The address check runs inside the socket's DNS lookup, so the address that was
 * checked is the address that is connected to: a name that resolves public for a check and private
 * for the connect (DNS rebinding) has nothing to exploit, because there is only one resolution.
 */
import { Agent, fetch as undiciFetch } from 'undici';
import { SafeFetchError, type Resolved } from './addresses';
import type { Hop, Transport, Vet } from './transport';

/**
 * The socket's DNS lookup. net and tls call it to turn the hostname into an address, so vetting here
 * means the connection can only go to an address that passed. SNI and certificate checks still use
 * the hostname, which undici sets as servername.
 */
function vettedLookup(vet: Vet) {
  return (
    hostname: string,
    options: { all?: boolean } | number | undefined,
    cb: (err: Error | null, address?: string | Resolved[], family?: number) => void,
  ) => {
    vet(hostname).then(
      (addrs) => {
        if (typeof options === 'object' && options?.all) cb(null, addrs);
        else cb(null, addrs[0].address, addrs[0].family);
      },
      (err) => cb(err),
    );
  };
}

export function nodeTransport(): Transport {
  const agents = new Map<Vet, Agent>();
  const agentFor = (vet: Vet) => {
    let agent = agents.get(vet);
    if (!agent) agents.set(vet, (agent = new Agent({ connect: { lookup: vettedLookup(vet) as never } })));
    return agent;
  };

  return {
    async send(hop: Hop, vet: Vet) {
      try {
        const res = await undiciFetch(hop.url.toString(), {
          method: hop.method,
          headers: [...hop.headers],
          body: hop.body as never,
          redirect: 'manual',
          signal: hop.signal,
          dispatcher: agentFor(vet),
        });
        return res as unknown as Response;
      } catch (err) {
        // undici wraps connect errors in TypeError('fetch failed'); surface our own refusal instead.
        const cause = (err as { cause?: unknown })?.cause;
        if (cause instanceof SafeFetchError) throw cause;
        throw err;
      }
    },
  };
}
