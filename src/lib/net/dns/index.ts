/**
 * DNS for server code on every runtime: the system resolver on Node (Docker, Vercel), DNS over
 * HTTPS on Cloudflare Workers, which has no node:dns.
 */
import { onWorkers } from '@/lib/runtime';
import type { Dns } from './types';

export type { Dns, Resolved } from './types';

let current: Promise<Dns> | null = null;

/** Loaded on first use, so a Worker never evaluates node:dns. */
export function dns(): Promise<Dns> {
  current ??= onWorkers() ? import('./doh').then((m) => m.dohDns) : import('./node').then((m) => m.nodeDns);
  return current;
}
