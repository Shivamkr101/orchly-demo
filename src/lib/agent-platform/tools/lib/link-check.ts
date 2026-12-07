/**
 * Checks that the external links an agent wrote exist: asked for sourced statistics, the model invents
 * them (12 of 57 links in one production article were 404s), and a prompt rule is not a guard. Only a
 * definite "does not exist" counts as dead (404, 410, unresolvable host): G2, Gartner and Forbes answer
 * bots with 403 or 429, and flagging those would delete genuine sources. Server-only.
 */

import { safeFetch, SafeFetchError } from '@/lib/security/safe-fetch';
import { sameHost } from '@/lib/url';

const LINK_RE = /(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
const TIMEOUT_MS = 6_000;
const CONCURRENCY = 12;
const MAX_LINKS = 80;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

export interface DeadLink {
  url: string;
  status: number | 'unreachable';
  /** The sentence the link sits in, so the model can find and fix the claim it supports. */
  context: string;
}

/** External links in a markdown body, with the sentence each one sits in. */
export function extractLinks(markdown: string, excludeHost?: string | null, limit = Infinity): { url: string; context: string }[] {
  const out = new Map<string, string>();
  for (const m of markdown.matchAll(LINK_RE)) {
    const url = m[2];
    if (out.has(url)) continue;
    if (!URL.canParse(url) || sameHost(url, excludeHost)) continue;
    const at = m.index ?? 0;
    const start = Math.max(markdown.lastIndexOf('\n', at), markdown.lastIndexOf('. ', at)) + 1;
    const endNl = markdown.indexOf('\n', at);
    const context = markdown.slice(start, endNl === -1 ? undefined : endNl).trim().slice(0, 240);
    out.set(url, context);
  }
  return [...out].slice(0, limit).map(([url, context]) => ({ url, context }));
}

async function status(url: string): Promise<number | 'unreachable'> {
  const attempt = async (method: 'HEAD' | 'GET') => {
    // Links come from article content, so any host is possible: SSRF-safe fetch.
    const res = await safeFetch(
      url,
      { method, redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,*/*' } },
      { timeoutMs: TIMEOUT_MS },
    );
    // Never read a GET body: the status is all we need.
    if (method === 'GET') res.body?.cancel().catch(() => {});
    return res.status;
  };
  try {
    const s = await attempt('HEAD');
    // Plenty of servers mishandle HEAD (405, 404 on HEAD only). Confirm a bad answer with GET.
    if (s === 404 || s === 405 || s === 410 || s >= 500) return await attempt('GET');
    return s;
  } catch (e) {
    // A link into a private network is not reachable by any reader either.
    if (e instanceof SafeFetchError && (e.code === 'blocked_host' || e.code === 'bad_url')) return 'unreachable';
    const code = (e as { cause?: { code?: string } })?.cause?.code;
    // A host that does not exist is dead. A timeout or reset is inconclusive, so it passes.
    return code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'unreachable' : 200;
  }
}

/** The links that definitely do not exist. Never throws. */
export async function findDeadLinks(markdown: string, excludeHost?: string | null): Promise<DeadLink[]> {
  const links = extractLinks(markdown, excludeHost, MAX_LINKS);
  const dead: DeadLink[] = [];
  let i = 0;
  const worker = async () => {
    while (i < links.length) {
      const link = links[i++];
      const s = await status(link.url).catch(() => 200 as const);
      if (s === 404 || s === 410 || s === 'unreachable') dead.push({ url: link.url, status: s, context: link.context });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, links.length) }, worker));
  return dead;
}

/** Instruction that goes back to the model alongside the dead links. */
export const DEAD_LINK_INSTRUCTION =
  'These links do not exist (404 or unknown host), so the claims they support are unverified. ' +
  'For each one, either replace it with a real source you open with web_search or scrape_page in this run, ' +
  'or delete the claim with edit_document. Never keep a statistic whose source you have not opened.';
