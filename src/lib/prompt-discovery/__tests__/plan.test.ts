import { describe, expect, it } from 'vitest';
import { apportion, planSlots } from '../plan';
import { brandMatcher, normPrompt, promptLikeness, PROMPT_LIKE, similarity } from '../text';

const US = { country: 'US', language: 'en' };

describe('apportion', () => {
  it('always sums to the total and follows the weights', () => {
    expect(apportion(20, [0.8, 0.2])).toEqual([16, 4]);
    expect(apportion(7, [1, 1, 1])).toEqual([3, 2, 2]);
    expect(apportion(5, [0.25, 0.5, 0.25]).reduce((a, b) => a + b)).toBe(5);
    expect(apportion(3, [0, 0])).toEqual([2, 1]);
  });
});

describe('planSlots', () => {
  it('honours the exact branded share and intent mix', () => {
    const slots = planSlots({ count: 20, markets: [US], topics: ['A', 'B'], brandedShare: 0.2, intentMix: { informational: 0.25, commercial: 0.5, transactional: 0.25 } });
    const sum = (f: (s: (typeof slots)[number]) => boolean) => slots.filter(f).reduce((a, s) => a + s.n, 0);
    expect(sum(() => true)).toBe(20);
    expect(sum((s) => s.branding === 'branded')).toBe(4);
    expect(sum((s) => s.topic === 'A')).toBe(10);
    expect(sum((s) => s.intent === 'commercial')).toBeGreaterThanOrEqual(9);
  });

  it('keeps small shares when many topics and markets divide a small count', () => {
    const slots = planSlots({ count: 10, markets: [US, { country: 'DE', language: 'de' }], topics: ['A', 'B', 'C', 'D'], brandedShare: 0.2, intentMix: { informational: 0.25, commercial: 0.5, transactional: 0.25 } });
    const sum = (f: (s: (typeof slots)[number]) => boolean) => slots.filter(f).reduce((a, s) => a + s.n, 0);
    expect(sum(() => true)).toBe(10);
    expect(sum((s) => s.branding === 'branded')).toBe(2);
    expect(sum((s) => s.intent === 'transactional')).toBeGreaterThanOrEqual(2);
    for (const t of ['A', 'B', 'C', 'D']) expect(sum((s) => s.topic === t)).toBeGreaterThanOrEqual(2);
  });

  it('splits across markets', () => {
    const slots = planSlots({ count: 10, markets: [US, { country: 'DE', language: 'de' }], topics: ['A'], brandedShare: 0, intentMix: { informational: 1, commercial: 0, transactional: 0 } });
    expect(slots.map((s) => [s.market.country, s.n])).toEqual([['US', 5], ['DE', 5]]);
  });
});

describe('text rules', () => {
  it('matches brand names as whole words, like the database', () => {
    const has = brandMatcher(['Attio', 'ab']);
    expect(has('How does Attio compare to HubSpot?')).toBe(true);
    expect(has('attio.com pricing')).toBe(true);
    expect(has('best attic insulation')).toBe(false);
    expect(has('ab testing tools')).toBe(false); // names under 3 characters are ignored
  });

  it('ignores trademark symbols and reads domain aliases as names', () => {
    const has = brandMatcher(['PINGLY™', 'pingly.example']);
    expect(has('Is PINGLY good for nonprofits?')).toBe(true);
    expect(has('pingly vs smsbase')).toBe(true);
    expect(has('texter app reviews')).toBe(false);
  });

  it('spots duplicates and light rewordings', () => {
    expect(normPrompt('Best CRM, for startups?')).toBe(normPrompt('best crm for startups'));
    expect(similarity('Which CRM is best for small startups?', 'What is the best CRM for small startups')).toBeGreaterThanOrEqual(0.8);
    expect(similarity('Which CRM is best for startups?', 'How do I register for 10DLC?')).toBeLessThan(0.2);
  });
});

describe('promptLikeness', () => {
  const like = (q: string) => promptLikeness(q) >= PROMPT_LIKE;
  it('keeps questions and conversational asks', () => {
    expect(like('which hipaa compliant messaging platforms include a baa and take under an hour to configure')).toBe(true);
    expect(like('how does pingly compare to smsbase for nonprofits?')).toBe(true);
    expect(like('best crm for a small agency')).toBe(true);
    expect(like('what should i look for in a school texting app')).toBe(true);
  });
  it('drops short head terms, part numbers and AI Mode replies', () => {
    expect(like('crm software')).toBe(false);
    expect(like('what is sms')).toBe(false);
    expect(like('yes go on')).toBe(false);
    expect(like('intelepeer us short code')).toBe(false);
  });
});
