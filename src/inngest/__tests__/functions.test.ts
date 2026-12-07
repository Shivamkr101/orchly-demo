import { describe, expect, it } from 'vitest';
import '@edition/server';
import { allFunctions, communityFunctions, paidFunctions } from '../functions';

const ids = (fns: readonly { id: (prefix?: string) => string }[]) => fns.map((f) => f.id());

describe('background functions', () => {
  it('serves every function once', () => {
    const all = ids(allFunctions());
    expect(new Set(all).size).toBe(all.length);
  });

  it('keeps paid functions out of the community list', () => {
    const community = new Set(ids(communityFunctions));
    expect(ids(paidFunctions.list()).filter((id) => community.has(id))).toEqual([]);
  });
});
