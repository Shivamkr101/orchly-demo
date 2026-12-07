/**
 * These cases are the contract between TypeScript and SQL.
 *
 * Every expectation here was run against the live database's kw_norm()/domain_norm() before being
 * written down, so this file is a record of agreed behaviour rather than a guess about it. If a
 * future change makes one of these fail, the SQL function has to change in the same commit or the
 * global cache starts missing silently.
 */
import { describe, it, expect } from 'vitest';
import { kwNorm, domainNorm, wordCount, isQuestion, marketKey } from '../normalize';

describe('kwNorm', () => {
  it('collapses case and internal whitespace', () => {
    expect(kwNorm('  Cold   Email   Deliverability ')).toBe('cold email deliverability');
  });

  it('is idempotent', () => {
    const once = kwNorm('  Email  Warmup ');
    expect(kwNorm(once)).toBe(once);
  });

  it('treats null, undefined and blank as empty', () => {
    expect(kwNorm(null)).toBe('');
    expect(kwNorm(undefined)).toBe('');
    expect(kwNorm('   ')).toBe('');
  });

  it('keeps punctuation, because the vendor prices it separately', () => {
    expect(kwNorm("SEO's")).toBe("seo's");
  });
});

describe('domainNorm', () => {
  it('strips scheme, www, path and query', () => {
    expect(domainNorm('https://www.Acmemail.com/blog?x=1')).toBe('acmemail.com');
  });

  it('accepts a bare domain unchanged', () => {
    expect(domainNorm('acmemail.com')).toBe('acmemail.com');
  });

  it('strips a port', () => {
    expect(domainNorm('http://example.com:8080/x')).toBe('example.com');
  });

  it('returns empty for nothing', () => {
    expect(domainNorm('')).toBe('');
    expect(domainNorm(null)).toBe('');
  });

  /*
   * The regression that motivated the SQL fix: an early version split on '/' only after failing to
   * strip the scheme, so every URL normalised to its own "domain" and the authority cache never hit.
   */
  it('does not leave a path on the key', () => {
    expect(domainNorm('https://www.acmemail.com/glossary/inboxwarmup')).not.toContain('/');
  });
});

describe('shape helpers', () => {
  it('counts words on the normalised form', () => {
    expect(wordCount('  Cold   Email  ')).toBe(2);
    expect(wordCount('sales')).toBe(1);
    expect(wordCount('')).toBe(0);
  });

  it('detects questions the way the generated column does', () => {
    expect(isQuestion('how to warm up an email domain')).toBe(true);
    expect(isQuestion('What Is CRM')).toBe(true);
    expect(isQuestion('email warmup tool')).toBe(false);
    // "how" must be a whole leading word, not a prefix.
    expect(isQuestion('however you slice it')).toBe(false);
  });

  it('builds a stable market key', () => {
    expect(marketKey('us', 'EN')).toBe('US|en');
  });
});
