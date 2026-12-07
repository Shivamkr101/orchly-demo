import { describe, expect, it } from 'vitest';
import { clustersAsGroups, groupDefsParam, groupRulesToParams, segmentParams, usableGroups, wantsSegments, type SegmentDefs } from '../segments';

const DEFS: SegmentDefs = {
  branded: ['acme', 'acme crm'],
  clusters: [
    { id: 'c1', name: 'Pricing', keywords: ['price', 'cost'] },
    { id: 'c2', name: 'Empty', keywords: [] },
  ],
  groups: [
    { id: 'g1', name: 'Blog', match: 'all', rules: [{ op: 'contains', value: '/blog/' }, { op: 'not_contains', value: 'tag' }] },
    { id: 'g2', name: 'Home or pricing', match: 'any', rules: [{ op: 'equals', value: '/' }, { op: 'contains', value: 'pricing' }] },
    { id: 'g3', name: 'No rules', match: 'all', rules: [] },
  ],
};
const sp = (q: string) => new URLSearchParams(q);

describe('segment definitions to pipe params', () => {
  it('reads nothing when no segment is selected', () => {
    expect(wantsSegments(sp('range=30d&country=usa'))).toBe(false);
    expect(wantsSegments(sp('branded=all'))).toBe(false);
    expect(wantsSegments(sp('branded=non_branded'))).toBe(true);
    expect(wantsSegments(sp('group_id=g1'))).toBe(true);
    expect(segmentParams(null, sp('branded=branded'))).toEqual({ params: {}, active: false });
  });

  it('branded includes or excludes the terms', () => {
    expect(segmentParams(DEFS, sp('branded=branded'))).toEqual({ params: { query_contains_any: ['acme', 'acme crm'] }, active: true });
    expect(segmentParams(DEFS, sp('branded=non_branded'))).toEqual({ params: { query_not_contains_any: ['acme', 'acme crm'] }, active: true });
    expect(segmentParams({ ...DEFS, branded: [] }, sp('branded=branded'))).toEqual({ params: {}, active: false });
  });

  it('a cluster overrides a branded include, and an unknown id resolves to nothing', () => {
    expect(segmentParams(DEFS, sp('branded=branded&cluster_id=c1')).params).toEqual({ query_contains_any: ['price', 'cost'] });
    expect(segmentParams(DEFS, sp('cluster_id=nope'))).toEqual({ params: {}, active: false });
    expect(segmentParams(DEFS, sp('cluster_id=c2'))).toEqual({ params: {}, active: false });
  });

  it('a content group becomes the grp_* predicate', () => {
    expect(segmentParams(DEFS, sp('group_id=g1')).params).toEqual({ grp_match: 'all', grp_contains: ['/blog/'], grp_not_contains: ['tag'] });
    expect(groupRulesToParams('any', DEFS.groups[1].rules)).toEqual({ grp_match: 'any', grp_contains: ['pricing'], grp_equals: ['/'] });
    expect(groupRulesToParams('weird', [])).toEqual({ grp_match: 'all' });
  });
});

describe('many groups as one pipe call', () => {
  it('numbers groups from 1 and encodes ops, as JSON so commas survive', () => {
    const groups = usableGroups(DEFS.groups);
    expect(groups.map((g) => g.id)).toEqual(['g1', 'g2']);
    const p = groupDefsParam(groups);
    expect(JSON.parse(p.group_matches)).toEqual(['all', 'any']);
    expect(JSON.parse(p.group_rules)).toEqual([[1, 'c', '/blog/'], [1, 'n', 'tag'], [2, 'e', '/'], [2, 'c', 'pricing']]);
    expect(JSON.parse(groupDefsParam([{ match: 'any', rules: [{ op: 'contains', value: 'a,b' }] }]).group_rules)).toEqual([[1, 'c', 'a,b']]);
  });

  it('a topic cluster is an any-group of contains rules; empty clusters drop out', () => {
    expect(clustersAsGroups(DEFS.clusters)).toEqual([
      { id: 'c1', name: 'Pricing', match: 'any', rules: [{ op: 'contains', value: 'price' }, { op: 'contains', value: 'cost' }] },
    ]);
  });
});
