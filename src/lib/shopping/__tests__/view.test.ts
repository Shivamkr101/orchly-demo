import { describe, expect, it } from 'vitest';
import { tabFromPath, promptRail } from '../view';

describe('tabFromPath', () => {
  it('reads the tab from the path', () => {
    expect(tabFromPath('/acme/shopping/prompts')).toBe('prompts');
    expect(tabFromPath('/acme/shopping/merchants?x=1'.split('?')[0])).toBe('merchants');
  });
  it('falls back to Brands', () => {
    expect(tabFromPath('/acme/shopping')).toBe('brands');
    expect(tabFromPath('/acme/shopping/nope')).toBe('brands');
    expect(tabFromPath(null)).toBe('brands');
  });
});

describe('promptRail', () => {
  it('counts every topic, whatever is selected, and lists empty topics after', () => {
    const rows = [{ topic_id: 'a', topic_name: 'A' }, { topic_id: 'a', topic_name: 'A' }, { topic_id: 'b', topic_name: 'B' }];
    expect(promptRail(rows, [{ id: 'c', name: 'C' }, { id: 'a', name: 'A' }])).toEqual([
      { id: 'a', name: 'A', promptCount: 2 },
      { id: 'b', name: 'B', promptCount: 1 },
      { id: 'c', name: 'C', promptCount: 0 },
    ]);
  });
});
