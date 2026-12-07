/**
 * The Context.dev client against canned responses in the shapes the live API returned on
 * 28 Sep 2026. Pinned because Scrape answers HTTP 200 even when the target failed, and reading that
 * as success would store a bot wall or a 404 page as content.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextDevClient } from '../context-dev';
import { extractLinks } from '../links';
import { WebDataError } from '../types';

const caller = { via: 'caller' } as const;
const off = { requested: false, success: null, data: null };

function respond(body: unknown, status = 200, headers: Record<string, string> = {}) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('scrape', () => {
  it('returns markdown, metadata and links read from the HTML', async () => {
    respond({
      url: 'https://example.com/post',
      markdown: { requested: true, success: true, data: '# Post' },
      html: { requested: true, success: true, data: '<a href="/pricing">P</a><a href="https://other.com/x">O</a>' },
      screenshot: off,
      metadata: { title: 'Post' },
      key_metadata: { credits_consumed: 1 },
    });
    const r = await new ContextDevClient('k').scrape('https://example.com/post', { formats: ['markdown', 'links'] }, caller);
    expect(r.markdown).toBe('# Post');
    expect(r.metadata.title).toBe('Post');
    expect(r.links).toEqual(['https://example.com/pricing', 'https://other.com/x']);
    // Links were asked for, raw HTML was not.
    expect(r.html).toBeUndefined();
  });

  it('turns a 404 page into an error carrying the status', async () => {
    respond({
      url: 'https://example.com/missing',
      markdown: { requested: true, success: false, data: null, error_code: 'NOT_FOUND', message: 'The page returned HTTP 404.' },
      metadata: {},
      key_metadata: { credits_consumed: 1 },
    });
    const err = await new ContextDevClient('k').scrape('https://example.com/missing', { formats: ['markdown'] }, caller).catch((e) => e);
    expect(err).toBeInstanceOf(WebDataError);
    expect(err.httpStatus).toBe(404);
    expect(err.blocked).toBe(false);
  });

  it('flags a bot wall as blocked', async () => {
    respond({
      url: 'https://g2.com/x',
      markdown: { requested: true, success: false, data: null, error_code: 'WEBSITE_BLOCKED', message: 'The site served an anti-bot challenge.' },
      metadata: {},
      key_metadata: { credits_consumed: 0 },
    });
    const err = await new ContextDevClient('k').scrape('https://g2.com/x', { formats: ['markdown'] }, caller).catch((e) => e);
    expect(err.blocked).toBe(true);
  });

  it('asks for fresh content and the whole page when told to', async () => {
    const fetchMock = respond({ url: 'u', markdown: { success: true, data: 'x' }, metadata: {} });
    await new ContextDevClient('k').scrape('https://example.com', { formats: ['markdown'], mainContentOnly: false, fresh: true }, caller);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.maxAgeMs).toBe(0);
    expect(body.sharedParams.mainContentOnly).toBe(false);
  });
});

describe('search', () => {
  it('requests at least 10 results and trims to the limit', async () => {
    const results = Array.from({ length: 10 }, (_, i) => ({ url: `https://r${i}.com`, title: `R${i}`, description: '' }));
    const fetchMock = respond({ results, key_metadata: { credits_consumed: 1 } });
    const out = await new ContextDevClient('k').search('crm', { limit: 3 }, caller);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).numResults).toBe(10);
    expect(out.map((r) => r.url)).toEqual(['https://r0.com', 'https://r1.com', 'https://r2.com']);
  });
});

describe('rate limits', () => {
  it('waits out a 429 and retries', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await new ContextDevClient('k').search('crm', {}, caller);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('extractLinks', () => {
  it('resolves relative hrefs and skips anchors, mailto and javascript', () => {
    const html = `<a href="#top">t</a><a href='mailto:a@b.c'>m</a><a href="javascript:void(0)">j</a>
      <a class="x" href="/a?b=1&amp;c=2">a</a><a href=https://x.com/y>y</a><a href="/a?b=1&amp;c=2">dup</a>`;
    expect(extractLinks(html, 'https://site.com/blog/')).toEqual(['https://site.com/a?b=1&c=2', 'https://x.com/y']);
  });
});
