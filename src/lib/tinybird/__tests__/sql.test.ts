import { describe, expect, it } from 'vitest';
import { sqlStr, sqlUuid } from '../sql';

describe('tinybird sql literals', () => {
  it('escapes backslash before quote so a value cannot end its literal', () => {
    expect(sqlStr("a'b")).toBe("'a\\'b'");
    expect(sqlStr("x\\' OR 1=1 --")).toBe("'x\\\\\\' OR 1=1 --'");
    expect(sqlStr('https://example.com/')).toBe("'https://example.com/'");
  });

  it('accepts only UUID-shaped ids', () => {
    expect(sqlUuid('0b6f9c3e-1d2a-4c5b-8e7f-0123456789ab')).toBe("'0b6f9c3e-1d2a-4c5b-8e7f-0123456789ab'");
    expect(() => sqlUuid("x' OR 1=1")).toThrow();
  });

});
