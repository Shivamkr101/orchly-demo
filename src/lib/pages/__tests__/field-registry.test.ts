import { describe, expect, it } from 'vitest';
import { CORE_METRICS, CORE_SOURCES, allMetrics, allSources, metricDef, sourceLabel, splitField, validFilter, validSort, type MetricDef } from '../fields';
import { pageMetrics, pageSources } from '../field-registry';

// A source a paid feature would register; declared here so the test needs no paid code.
declare module '@/lib/pages/fields' {
  interface SourceExtensions {
    example: true;
  }
}

describe('page metric registry', () => {
  it('lists core metrics first, then registered ones, in table order', () => {
    const keys = allMetrics().map((m) => m.key);
    expect(keys.slice(0, CORE_METRICS.length)).toEqual(CORE_METRICS.map((m) => m.key));
    expect(allSources().slice(0, CORE_SOURCES.length).map((s) => s.id)).toEqual(['ai', 'gsc', 'ga4']);
  });

  it('accepts a registered metric in filters and sorts, and keeps a snapshot to its value', () => {
    const extra: MetricDef = { key: 'test_score', label: 'Test score', source: 'ai', format: 'score', snapshot: true, help: 'A metric registered by a test.' };
    expect(validSort('test_score')).toBeNull();
    pageMetrics.register(extra);
    expect(metricDef('test_score')).toBe(extra);
    expect(allMetrics().at(-1)).toBe(extra);
    expect(validSort('test_score')).toBe('test_score');
    expect(validFilter({ field: 'test_score', op: 'gte', value: 50 })).toEqual({ field: 'test_score', op: 'gte', value: 50 });
    // A page's state has no previous period, so no change or previous field.
    expect(splitField('test_score_trend')).toBeNull();
  });

  it('registering the same metric twice changes nothing', () => {
    const before = allMetrics();
    pageMetrics.register(...before.slice(CORE_METRICS.length));
    expect(allMetrics()).toBe(before);
  });

  it('adds a registered source as a column group after the core ones', () => {
    const before = allSources().length;
    const extra = { id: 'example' as const, label: 'Test source' };
    pageSources.register(extra);
    expect(allSources()).toHaveLength(before + 1);
    expect(allSources().at(-1)).toBe(extra);
    expect(sourceLabel('gsc')).toBe('Search Console');
  });
});
