import { describe, expect, it } from 'vitest';
import { errorMessage } from '../errors';

describe('errorMessage', () => {
  it('reads an Error', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
  });

  it('accepts a thrown string', () => {
    expect(errorMessage('boom')).toBe('boom');
  });

  it('falls back for anything else', () => {
    expect(errorMessage({ code: 1 })).toBe('Unknown error');
    expect(errorMessage(null, 'Save failed')).toBe('Save failed');
    expect(errorMessage(new Error(''), 'Save failed')).toBe('Save failed');
  });
});
