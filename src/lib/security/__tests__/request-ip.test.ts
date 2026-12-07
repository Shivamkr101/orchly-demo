import { describe, expect, it } from 'vitest';
import { requestIp } from '../request-ip';

describe('requestIp', () => {
  it('prefers x-real-ip, then the first x-forwarded-for hop', () => {
    expect(requestIp(new Headers({ 'x-real-ip': '198.51.100.2', 'x-forwarded-for': '203.0.113.9' }))).toBe('198.51.100.2');
    expect(requestIp(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }))).toBe('203.0.113.9');
    expect(requestIp(new Headers())).toBeNull();
  });
});
