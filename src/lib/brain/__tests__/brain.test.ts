import { describe, expect, it, vi } from 'vitest';

// files.ts sends Inngest events on add; nothing here adds a file.
vi.mock('@/inngest/client', () => ({ inngest: { send: vi.fn() } }));

import { chunkText } from '../files';
import { pickKeyPaths } from '../website';
import { brainPromptBlock, personalPromptBlock } from '../prompt';
import { isPaused, type BrainItem } from '../types';

const item = (over: Partial<BrainItem>): BrainItem => ({
  id: Math.random().toString(36).slice(2), scope: 'workspace', section: 'products', group_id: null, kind: 'fact',
  content: 'A fact.', status: 'active', fact_check: true, source: 'you', source_ref: {}, conflicts_with: null,
  sort: 0, steers: null, review_at: null, created_at: '2026-09-01', updated_at: '2026-09-01', ...over,
});

describe('chunkText', () => {
  it('keeps short documents whole', () => {
    expect(chunkText('One paragraph that ends properly.')).toEqual([{ content: 'One paragraph that ends properly.', heading: null }]);
  });

  it('carries a heading onto the passages beneath it', () => {
    const out = chunkText('Pricing\n\nEssential is $49 a month.\n\nSupport\n\nEmail support on every plan.');
    expect(out).toEqual([
      { content: 'Essential is $49 a month.', heading: 'Pricing' },
      { content: 'Email support on every plan.', heading: 'Support' },
    ]);
  });

  it('splits on paragraphs and overlaps consecutive chunks', () => {
    const para = (n: number) => `Paragraph ${n} ${'word '.repeat(120).trim()}.`;
    const out = chunkText(Array.from({ length: 6 }, (_, i) => para(i)).join('\n\n'));
    expect(out.length).toBeGreaterThan(1);
    for (const c of out) expect(c.content.length).toBeLessThanOrEqual(1600 + 200);
    expect(out[1].content.startsWith(out[0].content.slice(-200).trim().slice(0, 20))).toBe(true);
  });

  it('never saves the carried overlap as a chunk of its own', () => {
    const long = `${Array.from({ length: 700 }, (_, i) => `w${i}`).join(' ')}.`;
    const out = chunkText([`${'Intro sentence here. '.repeat(70).trim()}`, long].join('\n\n'));
    const overlapOnly = out.filter((c, i) => i > 0 && out[i - 1].content.endsWith(c.content));
    expect(overlapOnly).toEqual([]);
    expect(out.some((c) => c.content.includes('w699'))).toBe(true);
  });

  it('returns nothing for empty text', () => {
    expect(chunkText('  \n\n ')).toEqual([]);
  });
});

describe('isPaused', () => {
  it('pauses strategy past its review date only', () => {
    expect(isPaused({ section: 'strategy', review_at: '2026-01-01' }, '2026-09-20')).toBe(true);
    expect(isPaused({ section: 'strategy', review_at: '2026-12-01' }, '2026-09-20')).toBe(false);
    expect(isPaused({ section: 'strategy', review_at: null }, '2026-09-20')).toBe(false);
    expect(isPaused({ section: 'products', review_at: '2026-01-01' }, '2026-09-20')).toBe(false);
  });
});

describe('brainPromptBlock', () => {
  const profile = { brand_name: 'Acme', brand_url: 'https://acme.example', primary_market: 'US', primary_language: 'English', about_the_brand: null, writing_style: null, aliases: null };

  it('uses live workspace items only', () => {
    const block = brainPromptBlock(profile, [
      item({ content: 'Live fact.' }),
      item({ content: 'Waiting for review.', status: 'review' }),
      item({ content: 'Switched off.', status: 'off' }),
      item({ content: 'Personal note.', scope: 'personal', section: null }),
      item({ content: 'Old priority.', section: 'strategy', review_at: '2020-01-01' }),
    ], []);
    expect(block).toContain('Live fact.');
    for (const hidden of ['Waiting for review.', 'Switched off.', 'Personal note.', 'Old priority.']) expect(block).not.toContain(hidden);
  });

  it('stays within budget and says how much was left out', () => {
    const many = Array.from({ length: 400 }, (_, i) => item({ content: `Product fact number ${i} ${'detail '.repeat(10)}` }));
    const block = brainPromptBlock(profile, many, []);
    expect(block.length).toBeLessThan(14_000 + 2_000);
    expect(block).toMatch(/\(\d+ more products items: get_brand_brain with section "products"\)/);
  });

  it('groups items under their group names and numbers priorities', () => {
    const block = brainPromptBlock(profile, [
      item({ content: 'Essential is $49.', group_id: 'g1' }),
      item({ content: 'Win agencies.', section: 'strategy' }),
    ], [{ id: 'g1', section: 'products', name: 'Pricing', sort: 0 }]);
    expect(block).toContain('Pricing:\n- Essential is $49.');
    expect(block).toContain('1. Win agencies.');
  });

  it('names files and points at inspect for a file', () => {
    expect(brainPromptBlock(profile, [], [], [{ name: 'Pricing sheet' }])).toContain('inspect (kind brain_file): Pricing sheet');
    expect(brainPromptBlock(profile, [], [])).toContain('None yet.');
  });
});

describe('personalPromptBlock', () => {
  it('is empty without active notes', () => {
    expect(personalPromptBlock([{ content: 'x', status: 'off' }])).toBe('');
  });
  it('lists active notes', () => {
    expect(personalPromptBlock([{ content: 'Lead with the number.', status: 'active' }])).toContain('- Lead with the number.');
  });
});

describe('pickKeyPaths', () => {
  const pick = (paths: string[]) => pickKeyPaths(paths, (p) => p);
  it('takes sections before the pages inside them, two per section', () => {
    expect(pick(['/products/b', '/products/a', '/products', '/pricing', '/products/c', '/blog/x', '/industries/banking'])).toEqual(['/pricing', '/products', '/products/b', '/industries/banking']);
  });
  it('ignores pages outside key sections and deeper than one level', () => {
    expect(pick(['/blog', '/careers', '/products/a/b'])).toEqual([]);
  });
});
