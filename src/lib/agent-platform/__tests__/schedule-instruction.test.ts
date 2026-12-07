import { describe, expect, it } from 'vitest';
import { scheduleInstruction } from '../schedule';

describe('scheduleInstruction', () => {
  it('stores no instruction as null, so the agent runs its own', () => {
    expect(scheduleInstruction(undefined)).toBeNull();
    expect(scheduleInstruction('   ')).toBeNull();
  });

  it('trims and caps a real one', () => {
    expect(scheduleInstruction('  Refresh the two pages that lost the most clicks  ')).toBe('Refresh the two pages that lost the most clicks');
    expect(scheduleInstruction('x'.repeat(5000))).toHaveLength(4000);
  });

  it('refuses one too short to brief a run', () => {
    expect(() => scheduleInstruction('do it')).toThrow(/leave it blank/);
  });
});
