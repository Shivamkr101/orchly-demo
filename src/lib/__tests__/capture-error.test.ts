import { describe, expect, it } from 'vitest';
import { redact } from '@/lib/observability/capture-error';

describe('redact', () => {
  it('strips keys, tokens, credentials and emails', () => {
    const out = redact(
      'failed for jane@acme.com with Bearer abcdefghijklmnop, api_key=sk_live_1234567890abcdef, ' +
        'postgres://user:hunter2@db.host/x and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart',
    );
    expect(out).not.toMatch(/jane@acme\.com|abcdefghijklmnop|sk_live|hunter2|eyJhbGci/);
  });

  it('leaves ordinary messages alone', () => {
    expect(redact('Run failed after 3 attempts: tokens used 1200')).toBe('Run failed after 3 attempts: tokens used 1200');
  });
});

