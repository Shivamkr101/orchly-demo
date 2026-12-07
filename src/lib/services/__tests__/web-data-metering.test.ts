/**
 * Background scraping is metered but never charged: `logAiUsage` charges whenever `creditsFor`
 * returns more than zero, so a feature name with the wrong funding would bill customers for work
 * they did not ask for. These tests pin the funding of the features that flow through lib/web-data.
 */
import { describe, it, expect } from 'vitest';
import { creditsFor } from '../credit-pricing';
import { USAGE_FEATURES } from '../usage-features';
import { providerRate } from '../provider-rates';

const BACKGROUND_FEATURES = ['citation-page-scan', 'content-index', 'onboarding-scrape'] as const;

describe('background scraping features', () => {
  it.each(BACKGROUND_FEATURES)('%s is metered but never charged', (feature) => {
    expect(USAGE_FEATURES[feature].funding).not.toBe('credits');
    // Units are what the vendor billed, so this is the realistic shape of a batch, not 1.
    expect(creditsFor({ feature, units: 120, costUsd: null })).toBe(0);
  });

  it('still charges the agent tools, which the customer did ask for', () => {
    // The guard above must not be so broad that it silences the surfaces that fund the platform.
    expect(creditsFor({ feature: 'web-search', units: 1 })).toBeGreaterThan(0);
    expect(creditsFor({ feature: 'web-scrape', units: 1 })).toBeGreaterThan(0);
  });
});

describe('web data unit kinds', () => {
  // Every kind a client can emit needs an entry, or a rate filled in later prices only part of the volume.
  it.each([
    ['context-dev', 'scrape'], ['context-dev', 'search'], ['context-dev', 'screenshot'], ['context-dev', 'map'], ['context-dev', 'styleguide'],
    ['firecrawl', 'scrape'], ['firecrawl', 'search'], ['firecrawl', 'screenshot'], ['firecrawl', 'map'], ['firecrawl', 'styleguide'],
    ['brightdata', 'unlocker'], ['brightdata', 'serp'],
  ] as const)('%s has a rate entry for %s', (vendor, unitKind) => {
    expect(providerRate(vendor, unitKind)).not.toBeNull();
  });
});
