/**
 * Written after a workspace built its entire topic map from another company's Search Console data.
 * The property had been linked for internal testing; nothing in the map said so, and every topic,
 * cluster and recommendation in it belonged to a different site.
 */
import { describe, it, expect } from 'vitest';
import { gscSiteMatchesBrand } from '@/lib/keywords/normalize';

describe('gscSiteMatchesBrand', () => {
  it('accepts every shape Search Console uses for the same site', () => {
    expect(gscSiteMatchesBrand('sc-domain:acme.com', 'acme.com')).toBe(true);
    expect(gscSiteMatchesBrand('https://acme.com/', 'acme.com')).toBe(true);
    expect(gscSiteMatchesBrand('https://www.acme.com/', 'acme.com')).toBe(true);
  });

  it('accepts a subdomain on either side', () => {
    expect(gscSiteMatchesBrand('https://blog.acme.com/', 'acme.com')).toBe(true);
    expect(gscSiteMatchesBrand('sc-domain:acme.com', 'blog.acme.com')).toBe(true);
  });

  // Two different sites that only share a prefix.
  it('rejects an unrelated property', () => {
    expect(gscSiteMatchesBrand('sc-domain:northwind.io', 'acmemail.com')).toBe(false);
  });

  it('does not match on a shared suffix that is not a domain boundary', () => {
    expect(gscSiteMatchesBrand('sc-domain:notacme.com', 'acme.com')).toBe(false);
    expect(gscSiteMatchesBrand('sc-domain:acme.com.evil.net', 'acme.com')).toBe(false);
  });

  it('is false when either side is missing', () => {
    expect(gscSiteMatchesBrand('sc-domain:acme.com', '')).toBe(false);
    expect(gscSiteMatchesBrand('', 'acme.com')).toBe(false);
  });
});
