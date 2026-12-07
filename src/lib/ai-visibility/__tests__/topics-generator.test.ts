import { describe, it, expect } from 'vitest';
import {
  extractHeadings,
  extractFirstSections,
  extractRelevantContent,
  dedupeCompetitors,
  validateTopicsInput,
} from '../topics-generator';

const html = `<html><head><style>.x{}</style><script>var a=1</script></head><body>
<nav><p>Menu link</p></nav>
<main><h1>Acme CRM</h1><p>The CRM for small teams.</p><h2>Pricing</h2><p>Starts at $10.</p></main>
<footer><p>Footer text</p></footer></body></html>`;

describe('topics-generator content extraction', () => {
  it('pulls H1-H3 text', () => {
    expect(extractHeadings(html)).toBe('Acme CRM\nPricing');
  });

  it('keeps main-content paragraphs and drops scripts, nav and footer', () => {
    const text = extractFirstSections(html, 1000);
    expect(text).toContain('The CRM for small teams.');
    expect(text).toContain('Starts at $10.');
    expect(text).not.toContain('Menu link');
    expect(text).not.toContain('Footer text');
    expect(text).not.toContain('var a');
  });

  it('caps by mode', () => {
    const big = 'x'.repeat(150000);
    expect(extractRelevantContent(big, 'full')).toHaveLength(100000);
    expect(extractRelevantContent('', 'full')).toBe('');
    expect(extractRelevantContent(html, 'topics-only')).toContain('Acme CRM');
  });
});

describe('dedupeCompetitors', () => {
  it('keeps the first of each domain', () => {
    const out = dedupeCompetitors([
      { competitorBrands: [{ name: 'A', domain: 'a.com' }, { name: 'B', domain: 'b.com' }] },
      { competitorBrands: [{ name: 'A2', domain: 'a.com' }] },
    ]);
    expect(out).toEqual([{ name: 'A', domain: 'a.com' }, { name: 'B', domain: 'b.com' }]);
  });
});

describe('validateTopicsInput', () => {
  it('matches the old edge function rules', () => {
    expect(validateTopicsInput({})).toBe('URL is required');
    expect(validateTopicsInput({ url: 'a.com' })).toBe('scrapedContent is required for this mode');
    expect(validateTopicsInput({ url: 'a.com', mode: 'prompts-only' })).toMatch(/topicName/);
    expect(validateTopicsInput({ url: 'a.com', mode: 'prompts-batch', selectedTopics: [] })).toMatch(/selectedTopics/);
    expect(validateTopicsInput({ url: 'a.com', mode: 'prompts-only', topicName: 'CRM' })).toBeNull();
  });
});
