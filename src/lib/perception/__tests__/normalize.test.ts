import { describe, expect, it } from 'vitest';
import { claimKey, flatten, quoteAppears, scanDayOf, stableUuid, termKey, weekOf } from '../normalize';
import { brandsNamedIn } from '../extract';

describe('quoteAppears', () => {
  const answer = flatten(
    '**SourceLoop** is a [lead attribution](https://x.com) tool. It *only* captures first-touch and\n' +
    'last-touch data [cite: 1.1.2], so for multi-touch you would need Dreamdata.',
  );

  it('matches across markdown the model dropped', () => {
    expect(quoteAppears(answer, 'SourceLoop is a lead attribution tool')).toBe(true);
    expect(quoteAppears(answer, 'It only captures first-touch and last-touch data')).toBe(true);
  });

  it('tolerates curly quotes, a trailing full stop and an ellipsis', () => {
    expect(quoteAppears(flatten("SourceLoop's setup is quick."), 'SourceLoop’s setup is quick')).toBe(true);
    expect(quoteAppears(answer, '...for multi-touch you would need Dreamdata.')).toBe(true);
  });

  it('rejects text that is not in the answer', () => {
    expect(quoteAppears(answer, 'SourceLoop supports every CRM on the market')).toBe(false);
    expect(quoteAppears(answer, 'tool')).toBe(false);
  });
});

describe('keys', () => {
  it('termKey folds case, punctuation and filler words', () => {
    expect(termKey('Ease of Setup')).toBe(termKey('ease of setup.'));
    expect(termKey('the very easy setup')).toBe('easy setup');
  });

  it('claimKey is stable for the same wording and differs for different claims', () => {
    expect(claimKey('SourceLoop costs $49/month.')).toBe(claimKey('sourceloop costs $49/month'));
    expect(claimKey('SourceLoop costs $49/month')).not.toBe(claimKey('SourceLoop costs $99/month'));
    expect(claimKey('x')).toMatch(/^[0-9a-f]{24}$/);
  });

  it('stableUuid is deterministic and UUID-shaped', () => {
    const a = stableUuid('answer-1', '0', 'claim', 'brand');
    expect(a).toBe(stableUuid('answer-1', '0', 'claim', 'brand'));
    expect(a).not.toBe(stableUuid('answer-1', '1', 'claim', 'brand'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('scheduling', () => {
  it('weekOf returns the Monday of the week', () => {
    expect(weekOf(new Date('2026-09-27T12:00:00Z'))).toBe('2026-09-21'); // Sunday
    expect(weekOf(new Date('2026-09-21T00:00:00Z'))).toBe('2026-09-21'); // Monday
    expect(weekOf(new Date('2026-09-23T23:59:00Z'))).toBe('2026-09-21');
  });

  it('scanDayOf spreads workspaces over the week, stably', () => {
    const d = scanDayOf('5d00695e-19fb-4960-8a5b-35fbc4fcb130');
    expect(d).toBeGreaterThanOrEqual(0);
    expect(d).toBeLessThan(7);
    expect(scanDayOf('5d00695e-19fb-4960-8a5b-35fbc4fcb130')).toBe(d);
  });
});

describe('brandsNamedIn', () => {
  const brands = [
    { id: 'own', name: 'SourceLoop', domain: null, isOwn: true, aliases: ['SourceLoop', 'Source Loop'] },
    { id: 'dd', name: 'Dreamdata', domain: null, isOwn: false, aliases: ['Dreamdata'] },
    { id: 'hs', name: 'HubSpot', domain: null, isOwn: false, aliases: ['HubSpot'] },
  ];

  it('orders tracked brands by first appearance, on whole words only', () => {
    const text = flatten('1. **Dreamdata**: great for B2B. 2. Source Loop: simple. Integrates with HubSpotter and HubSpot.');
    expect(brandsNamedIn(text, brands)).toEqual(['dd', 'own', 'hs']);
  });

  it('ignores brands that are not named', () => {
    expect(brandsNamedIn(flatten('Only Dreamdata here.'), brands)).toEqual(['dd']);
  });
});
