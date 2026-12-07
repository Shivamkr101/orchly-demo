import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  describePageDetail, foldContextContributions, loadContextContributions, runPageDetailEnrichers,
  type PageDetailEnricher, type PageDetailInput, type WorkspaceContext,
} from '../extensions';
import type { PageDetail } from '../detail';

// A source a paid feature would register; declared here so the test needs no paid code.
declare module '@/lib/pages/fields' {
  interface SourceExtensions {
    example: true;
  }
}

const admin = {} as SupabaseClient;
const ctx: WorkspaceContext = { host: 'example.com', sources: { ai: true, gsc: false, ga4: false }, pipeParams: {} };
const input: PageDetailInput = {
  admin, workspaceId: 'w1', ctx, path: '/blog/x', granularity: 'day',
  period: { date_from: '2026-01-01', date_to: '2026-01-30', prev_date_from: '2025-12-02', prev_date_to: '2025-12-31' },
  read: async () => [],
};

describe('page detail enrichers', () => {
  it('runs every enricher with the same inputs, at once, and merges what they return', async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const a: PageDetailEnricher = { key: 'a', load: async (i) => { started.push(`a:${i.path}`); await gate; return { auditSite: null }; } };
    const b: PageDetailEnricher = { key: 'b', load: async (i) => { started.push(`b:${i.path}`); return { fixAgent: null }; } };
    const merged = runPageDetailEnrichers(input, [a, b]);
    // b started while a is still waiting: they run concurrently.
    await Promise.resolve();
    expect(started).toEqual(['a:/blog/x', 'b:/blog/x']);
    release();
    expect(await merged).toEqual({ auditSite: null, fixAgent: null });
  });

  it('adds nothing when no feature registered one', async () => {
    expect(await runPageDetailEnrichers(input, [])).toEqual({});
  });

  it('lets a later enricher win a field both set', async () => {
    const first: PageDetailEnricher = { key: 'first', load: async () => ({ fixAgent: null, auditSite: null }) };
    const second: PageDetailEnricher = { key: 'second', load: async () => ({ auditSite: { siteId: 's1', pinned: true, hasCrawl: true } }) };
    expect(await runPageDetailEnrichers(input, [first, second])).toEqual({ fixAgent: null, auditSite: { siteId: 's1', pinned: true, hasCrawl: true } });
  });

  it('describes a page for inspect: found when any feature knows it, fields merged', () => {
    const detail = { path: '/x' } as PageDetail;
    const knows: PageDetailEnricher = { key: 'k', load: async () => ({}), describe: () => ({ found: true, fields: { audit: 'yes' } }) };
    const silent: PageDetailEnricher = { key: 's', load: async () => ({}) };
    expect(describePageDetail(detail, [silent, knows])).toEqual({ found: true, fields: { audit: 'yes' } });
    expect(describePageDetail(detail, [silent])).toEqual({ found: false, fields: {} });
  });
});

describe('workspace context contributors', () => {
  it('folds contributions over the core context; the brand domain wins over a fallback', async () => {
    const parts = await loadContextContributions(admin, 'w1', [
      { key: 'one', load: async () => ({ host: 'fallback.com', sources: { example: true }, pipeParams: { example_ids: '7' } }) },
      { key: 'two', load: async () => ({ pipeParams: { other: 'x' } }) },
    ]);
    expect(foldContextContributions(ctx, parts)).toEqual({
      host: 'example.com',
      sources: { ai: true, gsc: false, ga4: false, example: true },
      pipeParams: { example_ids: '7', other: 'x' },
    });
    expect(foldContextContributions({ ...ctx, host: null }, parts).host).toBe('fallback.com');
  });

  it('leaves the core context alone without contributors', () => {
    expect(foldContextContributions(ctx, [])).toEqual(ctx);
  });
});
