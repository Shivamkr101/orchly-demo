import { describe, expect, it } from 'vitest';
import { applyPromptFilter, hasPromptFilter, parsePromptFilter, type PromptFilterable } from '../prompt-tags';

const TAG = '11111111-1111-4111-8111-111111111111';

type FakeQuery = PromptFilterable<FakeQuery>;

/** A query that records each filter call it receives. */
function recordingQuery(calls: string[]): FakeQuery {
  const q: FakeQuery = {
    overlaps: (c) => (calls.push(`overlaps:${c}`), q),
    in: (c, v) => (calls.push(`in:${c}=${v.join('|')}`), q),
  };
  return q;
}

describe('prompt filters', () => {
  it('reads tag_id, branding and intent, dropping unknown values', () => {
    const f = parsePromptFilter(new URLSearchParams(`tag_id=${TAG},nope&branding=branded,other&intent=commercial,commercial,bogus`));
    expect(f).toEqual({ tagIds: [TAG], branding: ['branded'], intent: ['commercial'], promptIds: [] });
    expect(hasPromptFilter(f)).toBe(true);
  });

  it('treats absent and "all" as no filter', () => {
    const f = parsePromptFilter(new URLSearchParams('tag_id=all&branding=&intent=all'));
    expect(hasPromptFilter(f)).toBe(false);
  });

  it('narrows a query by every set filter', () => {
    const calls: string[] = [];
    applyPromptFilter(recordingQuery(calls), { tagIds: [TAG], branding: ['non_branded'], intent: ['commercial', 'transactional'] });
    expect(calls).toEqual(['overlaps:tag_ids', 'in:branding=non_branded', 'in:intent=commercial|transactional']);
  });

  it('reads prompt_id and narrows by id', () => {
    const f = parsePromptFilter(new URLSearchParams(`prompt_id=${TAG},not-a-uuid`));
    expect(f.promptIds).toEqual([TAG]);
    expect(hasPromptFilter(f)).toBe(true);
    const calls: string[] = [];
    applyPromptFilter(recordingQuery(calls), f);
    expect(calls).toEqual([`in:id=${TAG}`]);
  });
});
