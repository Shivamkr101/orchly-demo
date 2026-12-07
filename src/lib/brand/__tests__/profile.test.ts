import { describe, expect, it } from 'vitest';
import { cleanBrandPatch } from '../profile';

describe('cleanBrandPatch', () => {
  it('keeps editable fields and drops everything else', () => {
    const out = cleanBrandPatch({ brand_name: 'Acme', id: 'x', workspace_id: 'y', cover_image_refs: [], writing_style: 'Plain' });
    expect(out).toEqual({ brand_name: 'Acme', writing_style: 'Plain' });
  });
  it('normalises alias lists', () => {
    expect(cleanBrandPatch({ aliases: [' Acme Inc ', '', 'ACME'] })).toEqual({ aliases: ['Acme Inc', 'ACME'] });
  });
  it('rejects wrong types', () => {
    expect(() => cleanBrandPatch({ brand_name: 42 })).toThrow();
    expect(() => cleanBrandPatch({ aliases: 'Acme' })).toThrow();
  });
});
