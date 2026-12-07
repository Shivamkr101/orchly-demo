import { describe, expect, it } from 'vitest';
import { brainChanged, onBrainChanged } from '../events';

describe('brain change events', () => {
  it('notifies subscribers until they unsubscribe', () => {
    const seen: string[] = [];
    const off = onBrainChanged((id) => seen.push(id));
    brainChanged('ws-1');
    off();
    brainChanged('ws-2');
    expect(seen).toEqual(['ws-1']);
  });
});
