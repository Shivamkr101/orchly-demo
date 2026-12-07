import type { Resolved } from './addresses';

/** Resolves a host and throws unless every answer may be connected to. */
export type Vet = (host: string) => Promise<Resolved[]>;

/** One request, sent without following redirects. */
export interface Hop {
  url: URL;
  method: string;
  headers: Headers;
  /** Already bytes, a string or URLSearchParams, so a redirect can send it again. */
  body: string | Uint8Array | URLSearchParams | null | undefined;
  signal: AbortSignal;
}

/**
 * How one runtime sends a hop. `send` must never connect to an address `vet` has not accepted.
 * Redirects, timeouts and the body cap are handled above it, the same on every runtime.
 */
export interface Transport {
  send: (hop: Hop, vet: Vet) => Promise<Response>;
}
