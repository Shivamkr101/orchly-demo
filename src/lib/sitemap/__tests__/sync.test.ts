import { describe, expect, it } from 'vitest';
import { extractPageMeta, filterSitemapUrls, parseSitemapXml, sitemapUrlHash } from '../sync';

describe('parseSitemapXml', () => {
  it('reads urls with CDATA, dates and priority', () => {
    const xml = `<urlset>
      <url><loc><![CDATA[https://example.com/a]]></loc><lastmod>2026-01-02</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
      <url><loc>https://example.com/b</loc><lastmod>not a date</lastmod></url>
      <url><changefreq>daily</changefreq></url>
    </urlset>`;
    const { urls, nested } = parseSitemapXml(xml);
    expect(nested).toEqual([]);
    expect(urls).toEqual([
      { url: 'https://example.com/a', lastmod: '2026-01-02T00:00:00.000Z', changefreq: 'weekly', priority: 0.8 },
      { url: 'https://example.com/b', lastmod: undefined, changefreq: undefined, priority: undefined },
    ]);
  });

  it('reads a sitemap index', () => {
    const xml = `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap><sitemap><loc><![CDATA[https://example.com/s2.xml]]></loc></sitemap></sitemapindex>`;
    expect(parseSitemapXml(xml).nested).toEqual(['https://example.com/s1.xml', 'https://example.com/s2.xml']);
  });
});

describe('filterSitemapUrls', () => {
  const urls = ['https://x.com/blog/a', 'https://x.com/blog/tag/b', 'https://x.com/about'].map((url) => ({ url }));
  it('includes then excludes', () => {
    expect(filterSitemapUrls(urls, ['/blog/'], ['/tag/']).map((u) => u.url)).toEqual(['https://x.com/blog/a']);
    expect(filterSitemapUrls(urls)).toHaveLength(3);
  });
});

describe('extractPageMeta', () => {
  it('reads the title and either meta description order', () => {
    expect(extractPageMeta('<title> Hi <b>there</b></title><meta name="description" content="Desc">')).toEqual({ title: 'Hi there', description: 'Desc' });
    expect(extractPageMeta('<meta content="Other" name="description">').description).toBe('Other');
    expect(extractPageMeta('<meta property="og:description" content="OG">').description).toBe('OG');
  });
});

describe('sitemapUrlHash', () => {
  it('is the edge function hash (the DB trigger replaces it on insert anyway)', () => {
    expect(sitemapUrlHash('')).toBe('0');
    expect(sitemapUrlHash('a')).toBe('61');
    expect(sitemapUrlHash('https://example.com/')).toBe(sitemapUrlHash('https://example.com/'));
  });
});
