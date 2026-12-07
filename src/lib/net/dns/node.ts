import { promises as dns } from 'node:dns';
import type { Dns, Resolved } from './types';

const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA']);

export const nodeDns: Dns = {
  async resolve(host) {
    return (await dns.lookup(host, { all: true })) as Resolved[];
  },
  async reverse(ip) {
    try {
      return await dns.reverse(ip);
    } catch (err) {
      if (NO_RECORD.has((err as { code?: string }).code ?? '')) return [];
      throw err;
    }
  },
};
