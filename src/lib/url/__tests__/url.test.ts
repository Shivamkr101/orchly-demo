import { describe, expect, it } from 'vitest';
import { bareHost, canonicalUrl, isWithinHost, parseUrl, sameCanonicalUrl, sameHost, withScheme } from '..';

describe('url', () => {
  it('reads the host from a URL or a bare domain the same way', () => {
    for (const input of ['acme.com', 'ACME.com/', 'https://www.acme.com/pricing?x=1', 'http://acme.com:8080', ' www.acme.com. ']) {
      expect(bareHost(input)).toBe('acme.com');
    }
    expect(bareHost('blog.acme.co.uk/post')).toBe('blog.acme.co.uk');
  });

  it('answers null when there is no host', () => {
    for (const input of [null, undefined, '', '   ', 'not a url at all', 'https://']) {
      expect(bareHost(input)).toBeNull();
    }
  });

  it('parses with https assumed and keeps an explicit scheme', () => {
    expect(parseUrl('acme.com/a')?.href).toBe('https://acme.com/a');
    expect(parseUrl('http://acme.com')?.protocol).toBe('http:');
    expect(withScheme('acme.com')).toBe('https://acme.com');
    expect(withScheme('http://acme.com')).toBe('http://acme.com');
  });

  it('compares hosts and subdomains', () => {
    expect(sameHost('https://www.acme.com/x', 'acme.com')).toBe(true);
    expect(sameHost('acme.com', 'acme.co')).toBe(false);
    expect(sameHost(null, null)).toBe(false);
    expect(isWithinHost('https://blog.acme.com/x', 'acme.com')).toBe(true);
    expect(isWithinHost('acme.com', 'www.acme.com')).toBe(true);
    expect(isWithinHost('notacme.com', 'acme.com')).toBe(false);
  });

  it.each([
    ['https://www.example.com/r/acme/comments/1abc/best_tools/#:~:text=acme', 'https://example.com/r/acme/comments/1abc/best_tools'],
    ['https://example.com/r/acme/comments/2def/?utm_source=chatgpt.com', 'https://example.com/r/acme/comments/2def'],
    ['https://www.Example.org/article/?ref=social&fbclid=xxx&utm_campaign=launch', 'https://example.org/article'],
    ['https://example.com/page?b=2&a=1', 'https://example.com/page?a=1&b=2'],
    ['https://example.com/page/', 'https://example.com/page'],
    ['https://example.com/', 'https://example.com/'],
    ['not a url', 'not a url'],
  ])('canonicalUrl(%s)', (input, expected) => {
    expect(canonicalUrl(input)).toBe(expected);
  });

  it('treats tracking parameters and fragments as the same page', () => {
    expect(sameCanonicalUrl('https://www.example.com/a/?utm_medium=x#top', 'https://example.com/a')).toBe(true);
    expect(sameCanonicalUrl('https://example.com/a', 'https://example.com/b')).toBe(false);
  });
});
