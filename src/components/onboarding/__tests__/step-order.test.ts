import { describe, expect, it } from 'vitest';
import { onboardingSteps } from '../registry';
import {
  COMMUNITY_STEP_KEYS, LEGACY_STEP_ORDER, legacyStepNumber, nextStepKey, orderSteps, previewStepKey,
  previousStepKey, resumeStepKey,
} from '../step-order';

const COMMUNITY = [...COMMUNITY_STEP_KEYS];
const CLOUD = [...LEGACY_STEP_ORDER];

/** The registered order, by key, without loading any step component. */
const registeredOrder = () =>
  orderSteps(
    COMMUNITY_STEP_KEYS.map((key) => ({ key })),
    onboardingSteps.list().map(({ step, after }) => ({ step: { key: step.key }, after })),
  ).map((s) => s.key);

describe('onboarding step order', () => {
  it('community edition: brand, market, topics, competitors', () => {
    if (onboardingSteps.list().length) return; // ee/client already loaded by another test file
    expect(registeredOrder()).toEqual(['brand_website', 'market_language', 'topics', 'competitors']);
  });

  it('Orchly Cloud: discovery after market_language, subscribe last', async () => {
    await import('@edition/client');
    if (!onboardingSteps.list().length) return; // community build: ee/ absent
    expect(registeredOrder()).toEqual(['brand_website', 'market_language', 'discovery', 'topics', 'competitors', 'subscribe']);
  }, 30_000); // loading the whole paid client is slow when the full suite runs at once

  it('inserts by key, appends without one, and ignores a repeated key', () => {
    const keys = (xs: { key: string }[]) => xs.map((x) => x.key);
    const base = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
    expect(keys(orderSteps(base, [{ step: { key: 'x' }, after: 'a' }, { step: { key: 'z' } }]))).toEqual(['a', 'x', 'b', 'c', 'z']);
    expect(keys(orderSteps(base, [{ step: { key: 'x' }, after: 'missing' }]))).toEqual(['a', 'b', 'c', 'x']);
    expect(keys(orderSteps(base, [{ step: { key: 'b' }, after: 'c' }]))).toEqual(['a', 'b', 'c']);
  });
});

describe('next and previous step', () => {
  it('moves along the given order', () => {
    expect(nextStepKey(COMMUNITY, 'market_language')).toBe('topics');
    expect(nextStepKey(CLOUD, 'market_language')).toBe('discovery');
    expect(previousStepKey(CLOUD, 'topics')).toBe('discovery');
    expect(previousStepKey(COMMUNITY, 'topics')).toBe('market_language');
  });

  it('has no next after the last step and no previous before the first', () => {
    expect(nextStepKey(COMMUNITY, 'competitors')).toBeNull();
    expect(nextStepKey(CLOUD, 'subscribe')).toBeNull();
    expect(previousStepKey(COMMUNITY, 'brand_website')).toBeNull();
    expect(nextStepKey(COMMUNITY, 'unknown')).toBeNull();
  });
});

describe('resume', () => {
  it('starts at the first step with nothing saved', () => {
    expect(resumeStepKey(COMMUNITY, null, null)).toBe('brand_website');
    expect(resumeStepKey(CLOUD, undefined, 0)).toBe('brand_website');
  });

  it('continues after the saved key, preferring it over the number', () => {
    expect(resumeStepKey(CLOUD, 'market_language', 5)).toBe('discovery');
    expect(resumeStepKey(COMMUNITY, 'market_language', 5)).toBe('topics');
    expect(resumeStepKey(COMMUNITY, 'topics', null)).toBe('competitors');
  });

  it('maps a legacy number through the old order', () => {
    // 1 brand_website, 2 market_language, 3 discovery, 4 topics, 5 competitors, 6 subscribe
    expect(resumeStepKey(CLOUD, null, 1)).toBe('market_language');
    expect(resumeStepKey(CLOUD, null, 3)).toBe('topics');
    expect(resumeStepKey(CLOUD, null, 4)).toBe('competitors');
    expect(resumeStepKey(CLOUD, null, 5)).toBe('subscribe');
    expect(resumeStepKey(COMMUNITY, null, 2)).toBe('topics');
    expect(resumeStepKey(COMMUNITY, null, 4)).toBe('competitors');
  });

  it('skips a completed step this edition does not have to the next registered one', () => {
    expect(resumeStepKey(COMMUNITY, 'discovery', null)).toBe('topics');
    expect(resumeStepKey(COMMUNITY, null, 3)).toBe('topics');
  });

  it('stays on the last step when nothing registered follows', () => {
    expect(resumeStepKey(CLOUD, 'subscribe', 6)).toBe('subscribe');
    expect(resumeStepKey(CLOUD, null, 6)).toBe('subscribe');
    expect(resumeStepKey(COMMUNITY, 'competitors', null)).toBe('competitors');
    expect(resumeStepKey(COMMUNITY, 'subscribe', null)).toBe('competitors');
    expect(resumeStepKey(COMMUNITY, null, 9)).toBe('brand_website');
  });

  it('writes the legacy number that maps back to the same key', () => {
    for (const key of LEGACY_STEP_ORDER) expect(LEGACY_STEP_ORDER[legacyStepNumber(key) - 1]).toBe(key);
    expect(legacyStepNumber('unknown')).toBe(0);
  });
});

describe('dev preview step', () => {
  it('takes a key or a clamped 1-based position', () => {
    expect(previewStepKey(CLOUD, 'topics')).toBe('topics');
    expect(previewStepKey(CLOUD, '3')).toBe('discovery');
    expect(previewStepKey(COMMUNITY, '9')).toBe('competitors');
    expect(previewStepKey(COMMUNITY, 'nonsense')).toBe('brand_website');
  });
});
