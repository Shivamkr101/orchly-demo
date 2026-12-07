import { describe, expect, it } from 'vitest';
import { safeRedirectPath } from '../safe-redirect';

describe('safeRedirectPath', () => {
  it('keeps same-origin paths', () => {
    expect(safeRedirectPath('/dashboard?x=1')).toBe('/dashboard?x=1');
  });

  it('rejects anything that can leave the origin', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', '/\t/evil.com', 'evil.com', '', null, undefined]) {
      expect(safeRedirectPath(bad as string | null | undefined)).toBe('/');
    }
  });
});
