import { describe, expect, it } from 'vitest';
import { normaliseTotpCode, twoFactorState, verifiedTotpFactors } from '../mfa-status';

describe('twoFactorState', () => {
  const verified = { id: 'f1', factor_type: 'totp', status: 'verified' };
  const pending = { id: 'f2', factor_type: 'totp', status: 'unverified' };

  it('is off with no verified factor', () => {
    expect(twoFactorState([], { currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('off');
    expect(twoFactorState([pending], { currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('off');
    expect(twoFactorState(null, null)).toBe('off');
  });

  it('needs a step-up until the session is aal2', () => {
    expect(twoFactorState([verified], { currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('step_up');
    expect(twoFactorState([verified], { currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('verified');
  });

  it('ignores other factor types', () => {
    expect(verifiedTotpFactors([{ id: 'p', factor_type: 'phone', status: 'verified' }, verified])).toEqual([verified]);
  });
});

describe('normaliseTotpCode', () => {
  it('accepts six digits, spaces tolerated', () => {
    expect(normaliseTotpCode('123 456')).toBe('123456');
    expect(normaliseTotpCode('12345')).toBeNull();
    expect(normaliseTotpCode('12a456')).toBeNull();
  });
});
