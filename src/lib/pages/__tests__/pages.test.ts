import { describe, expect, it } from 'vitest';
import { QUICK_FILTERS, decodeFilters, encodeFilters, splitField, validFilter, validSort } from '../fields';
import { filterParams, normalisePath } from '../server';

describe('fields', () => {
  it('reads a metric three ways', () => {
    expect(splitField('clicks')).toEqual({ metric: 'clicks', mode: 'value' });
    expect(splitField('ai_crawls_trend')).toEqual({ metric: 'ai_crawls', mode: 'trend' });
    expect(splitField('engagement_rate_prev')).toEqual({ metric: 'engagement_rate', mode: 'prev' });
    expect(splitField('clicks; DROP TABLE')).toBeNull();
  });

  it('rejects anything that could reach SQL as an identifier or a half-typed value', () => {
    expect(validFilter({ field: 'nope', op: 'gte', value: 1 })).toBeNull();
    expect(validFilter({ field: 'clicks', op: 'lost' })).toBeNull(); // new/lost are change-mode ops
    expect(validFilter({ field: 'clicks', op: 'gte', value: '' })).toBeNull();
    expect(validFilter({ field: 'position', op: 'between', value: 4 })).toBeNull();
    expect(validFilter({ field: 'clicks_trend', op: 'lte', value: '-20' })).toEqual({ field: 'clicks_trend', op: 'lte', value: -20 });
    expect(validSort('impressions_trend')).toBe('impressions_trend');
    expect(validSort('1; drop')).toBeNull();
  });

  it('round-trips filters through the URL and drops junk', () => {
    const f = [{ field: 'citations_trend', op: 'lte', value: -20 }, { field: 'url', op: 'contains', text: '/blog/' }] as const;
    expect(decodeFilters(encodeFilters([...f]))).toEqual(f);
    expect(decodeFilters('not json')).toEqual([]);
  });

  it('every quick filter is a valid set of chips', () => {
    for (const q of QUICK_FILTERS) for (const f of q.filters) expect(validFilter(f), `${q.id} ${f.field}`).not.toBeNull();
  });
});

describe('filterParams', () => {
  it('keeps the four lists in order as strings, so the cache key cannot confuse two filter sets', () => {
    const a = filterParams([{ field: 'clicks', op: 'gte', value: 10 }, { field: 'impressions', op: 'lte', value: 5 }]);
    const b = filterParams([{ field: 'clicks', op: 'lte', value: 5 }, { field: 'impressions', op: 'gte', value: 10 }]);
    expect(a.f_field).toBe('clicks,impressions');
    expect(a.f_op).toBe('gte,lte');
    expect(b.f_op).toBe('lte,gte');
    expect(typeof a.f_v1).toBe('string');
  });

  it('sends new and lost on the base metric, which the pipe compares with its previous value', () => {
    expect(filterParams([{ field: 'impressions_trend', op: 'lost' }]).f_field).toBe('impressions');
  });

  it('maps text filters to their own params', () => {
    expect(filterParams([{ field: 'url', op: 'starts_with', text: 'https://www.x.com/Blog/?a=1' }])).toEqual({ url_starts_with: '/blog' });
    expect(filterParams([{ field: 'folder', op: 'is', text: '' }])).toEqual({ folder: '__root__' });
  });
});

describe('normalisePath matches the page key the rollup writes', () => {
  it.each([
    ['https://orchly.ai//about/', '/about'],
    ['/Blog/Post/', '/blog/post'],
    ['blog', '/blog'],
    ['/', '/'],
    ['/a?utm_source=chatgpt.com#x', '/a'],
  ])('%s -> %s', (input, out) => expect(normalisePath(input)).toBe(out));
});
