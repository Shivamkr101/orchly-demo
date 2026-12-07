import { describe, expect, it } from 'vitest';
import { coerceValue, matchOption, optionEntries, PropertyValueError } from '../schema';
import type { PropertyDef } from '../schema';

/** The Status column every grid is created with (lib/grids/server.ts). */
const status = {
  key: 'status',
  label: 'Status',
  type: 'status',
  config: {
    groups: [
      { name: 'To do', options: [{ id: 'todo', label: 'To do', color: 'gray' }] },
      { name: 'In progress', options: [{ id: 'doing', label: 'In progress', color: 'amber' }] },
      { name: 'Done', options: [{ id: 'done', label: 'Done', color: 'green' }] },
    ],
  },
} as unknown as PropertyDef;

const tags = {
  key: 'tags',
  label: 'Tags',
  type: 'multi_select',
  config: { options: [{ id: 'high_impact', label: 'High impact' }, { id: 'quick_win', label: 'Quick win' }] },
} as unknown as PropertyDef;

describe('optionEntries', () => {
  it('reads a status property through its groups', () => {
    expect(optionEntries(status).map((o) => o.id)).toEqual(['todo', 'doing', 'done']);
    expect(optionEntries(status)[1].label).toBe('In progress');
  });
});

describe('matchOption', () => {
  it('takes the stored id unchanged', () => {
    expect(matchOption(status, 'todo')).toBe('todo');
  });
  it('takes the label a person sees, which is what the model writes', () => {
    // The production failure on thread 898b75c2, 20 Sep 2026.
    expect(matchOption(status, 'To Do')).toBe('todo');
    expect(matchOption(status, 'In Progress')).toBe('doing');
  });
  it('ignores case, spaces, hyphens and underscores', () => {
    expect(matchOption(status, 'TO_DO')).toBe('todo');
    expect(matchOption(status, 'to-do')).toBe('todo');
    expect(matchOption(status, ' Done ')).toBe('done');
  });
  it('still refuses a value that means none of them', () => {
    expect(matchOption(status, 'blocked')).toBeNull();
  });
});

describe('coerceValue', () => {
  it('stores the id for a label it was given', () => {
    expect(coerceValue(status, 'To Do')).toBe('todo');
  });
  it('names the allowed values, with their labels, when it cannot match', () => {
    try {
      coerceValue(status, 'Blocked');
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(PropertyValueError);
      // The label is printed only where it adds something: "todo" already says "To do".
      expect((e as Error).message).toContain('todo, doing (In progress), done');
    }
  });
  it('resolves every value of a multi_select, not just the first', () => {
    expect(coerceValue(tags, ['High impact', 'quick-win'])).toEqual(['high_impact', 'quick_win']);
  });
  it('accepts a scalar where a multi_select expects a list', () => {
    expect(coerceValue(tags, 'High impact')).toEqual(['high_impact']);
  });
  it('leaves a status with no configured options alone', () => {
    const open = { key: 's', label: 'S', type: 'status', config: {} } as unknown as PropertyDef;
    expect(coerceValue(open, 'anything')).toBe('anything');
  });
});
