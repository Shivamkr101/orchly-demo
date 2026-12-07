/**
 * Provider choice and the Firecrawl, Bright Data and built-in clients against canned answers, so each
 * one hands callers the same shapes the Context.dev client does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightDataWebData } from '../brightdata';
import { BuiltinWebData } from '../builtin';
import { FirecrawlWebData } from '../firecrawl';
import { WebDataError } from '../types';
import { webDataMeter, webDataVendor } from '../vendor';

vi.mock('@/lib/security/safe-fetch', () => ({ safeFetch: (...args: Parameters<typeof fetch>) => fetch(...args) }));

const caller = { via: 'caller' } as const;
const HTML = '<html><head><title>Acme</title><link rel="icon" href="/favicon.png"></head><body><nav>menu</nav><h1>Acme</h1><p>Widgets for everyone.</p><a href="/pricing">Pricing</a></body></html>';

function answer(...bodies: (unknown | Response)[]) {
  const mock = vi.fn();
  for (const b of bodies) mock.mockResolvedValueOnce(b instanceof Response ? b : new Response(JSON.stringify(b)));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => vi.unstubAllGlobals());

describe('webDataVendor', () => {
  it('uses the named provider, else the first configured one, else the built-in one', () => {
    expect(webDataVendor({})).toBe('builtin');
    expect(webDataVendor({ BRIGHTDATA_API_KEY: 'k' })).toBe('builtin');
    expect(webDataVendor({ BRIGHTDATA_API_KEY: 'k', BRIGHTDATA_UNLOCKER_ZONE: 'z' })).toBe('brightdata');
    expect(webDataVendor({ FIRECRAWL_API_URL: 'http://firecrawl:3002', BRIGHTDATA_API_KEY: 'k', BRIGHTDATA_UNLOCKER_ZONE: 'z' })).toBe('firecrawl');
    expect(webDataVendor({ CONTEXT_DEV_API_KEY: 'k', FIRECRAWL_API_KEY: 'k' })).toBe('context-dev');
    expect(webDataVendor({ CONTEXT_DEV_API_KEY: 'k', WEB_DATA_PROVIDER: 'builtin' })).toBe('builtin');
  });
});

describe('webDataMeter', () => {
  it('bills the configured vendor, and nothing for the built-in reader', () => {
    expect(webDataMeter('scrape', {})).toBeNull();
    expect(webDataMeter('scrape', { CONTEXT_DEV_API_KEY: 'k' })).toEqual({ vendor: 'context-dev', unitKind: 'scrape' });
    const bd = { BRIGHTDATA_API_KEY: 'k', BRIGHTDATA_UNLOCKER_ZONE: 'z' };
    expect(webDataMeter('screenshot', bd)).toEqual({ vendor: 'brightdata', unitKind: 'unlocker' });
    expect(webDataMeter('search', bd)).toEqual({ vendor: 'brightdata', unitKind: 'serp' });
  });
});

describe('Firecrawl', () => {
  const fc = new FirecrawlWebData('k', 'https://api.firecrawl.dev');

  it('scrapes markdown, links and metadata', async () => {
    const mock = answer({ success: true, data: { markdown: '# Post', links: ['https://example.com/a', 'mailto:x@example.com'], metadata: { title: 'Post', statusCode: 200, sourceURL: 'https://example.com/post' } } });
    const r = await fc.scrape('https://example.com/post', { formats: ['markdown', 'links'], fresh: true }, caller);
    expect(r).toMatchObject({ url: 'https://example.com/post', markdown: '# Post', links: ['https://example.com/a'], metadata: { title: 'Post' } });
    const body = JSON.parse(mock.mock.calls[0][1].body);
    expect(body).toMatchObject({ formats: ['markdown', 'links'], maxAge: 0, onlyMainContent: true });
  });

  it('turns a 404 target into an error with its status', async () => {
    answer({ success: true, data: { markdown: 'Not found', metadata: { statusCode: 404 } } });
    const e = await fc.scrape('https://example.com/gone', { formats: ['markdown'] }, caller).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WebDataError);
    expect((e as WebDataError).httpStatus).toBe(404);
  });

  it('reads v2 and v1 search answers and map links', async () => {
    answer(
      { success: true, data: { web: [{ url: 'https://a.example', title: 'A', description: 'a' }] } },
      { success: true, data: [{ url: 'https://b.example', title: 'B' }] },
      { success: true, links: [{ url: 'https://example.com/x' }, 'https://example.com/y'] },
    );
    expect(await fc.search('q', {}, caller)).toEqual([{ url: 'https://a.example', title: 'A', description: 'a' }]);
    expect(await fc.search('q', {}, caller)).toEqual([{ url: 'https://b.example', title: 'B', description: '' }]);
    expect((await fc.mapSite('example.com', {}, caller)).map((u) => u.url)).toEqual(['https://example.com/x', 'https://example.com/y']);
  });

  it('maps branding to a styleguide and brand marks', async () => {
    const branding = { colors: { primary: '#ff0066', background: '#fff' }, typography: { fontFamilies: { primary: 'Inter', heading: 'Geist' } }, images: { logo: 'https://example.com/logo.svg', favicon: 'https://example.com/icon.png' } };
    answer({ success: true, data: { branding } }, { success: true, data: { branding } });
    const sg = await fc.styleguide('example.com', caller);
    expect(sg?.colors.accent).toBe('#ff0066');
    expect(sg?.typography).toEqual({ headings: { h1: { fontFamily: 'Geist' } }, p: { fontFamily: 'Inter' } });
    expect(await fc.brand('example.com', caller)).toEqual({ logo: 'https://example.com/logo.svg', icon: 'https://example.com/icon.png' });
  });
});

describe('Bright Data', () => {
  beforeEach(() => vi.stubEnv('BRIGHTDATA_API_KEY', 'k'));
  afterEach(() => vi.unstubAllEnvs());

  it('reads a page through the Web Unlocker zone', async () => {
    const mock = answer(new Response(HTML));
    const r = await new BrightDataWebData('unlocker', null).scrape('https://example.com', { formats: ['markdown', 'links'] }, caller);
    expect(r.markdown).toContain('Widgets for everyone.');
    expect(r.markdown).not.toContain('menu');
    expect(r.links).toEqual(['https://example.com/pricing']);
    expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({ zone: 'unlocker', url: 'https://example.com', format: 'raw' });
  });

  it('searches through the SERP zone, and says so when there is none', async () => {
    answer({ organic: [{ link: 'https://a.example', title: 'A', description: 'a' }] });
    expect(await new BrightDataWebData('u', 'serp').search('q', {}, caller)).toEqual([{ url: 'https://a.example', title: 'A', description: 'a' }]);
    await expect(new BrightDataWebData('u', null).search('q', {}, caller)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });
});

describe('built-in', () => {
  const builtin = new BuiltinWebData();

  it('reads a page with a plain fetch', async () => {
    answer(new Response(HTML, { headers: { 'content-type': 'text/html' } }));
    const r = await builtin.scrape('https://example.com', { formats: ['markdown'] });
    expect(r.markdown).toContain('# Acme');
    expect(r.metadata.title).toBe('Acme');
  });

  it('refuses search and screenshots as unsupported', async () => {
    await expect(builtin.search()).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(builtin.scrape('https://example.com', { formats: ['screenshot'] })).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });

  it('lists URLs from robots.txt sitemaps, following an index', async () => {
    answer(
      new Response('User-agent: *\nSitemap: https://example.com/index.xml'),
      new Response('<sitemapindex><sitemap><loc>https://example.com/pages.xml</loc></sitemap></sitemapindex>'),
      new Response('<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/about</loc></url></urlset>'),
    );
    expect((await builtin.mapSite('example.com', { limit: 10 })).map((u) => u.url)).toEqual(['https://example.com/', 'https://example.com/about']);
  });

  it('finds the site icon', async () => {
    answer(new Response(HTML, { headers: { 'content-type': 'text/html' } }));
    expect(await builtin.brand('example.com')).toEqual({ logo: null, icon: 'https://example.com/favicon.png' });
  });
});
