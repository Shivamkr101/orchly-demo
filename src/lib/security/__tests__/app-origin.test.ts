import { describe, expect, it } from 'vitest';
import { allowedAppOrigins, appReturnOrigin } from '../app-origin';

describe('appReturnOrigin', () => {
  const cloud = { NEXT_PUBLIC_APP_URL: 'https://app.orchly.ai' };

  it('keeps the app origins', () => {
    expect(appReturnOrigin('https://app.orchly.ai', cloud)).toBe('https://app.orchly.ai');
    expect(appReturnOrigin('http://localhost:3000', {})).toBe('http://localhost:3000');
  });

  it('trusts the Vercel production domain when no app URL is set', () => {
    expect(appReturnOrigin('https://evil.test', { VERCEL_PROJECT_PRODUCTION_URL: 'app.orchly.ai' })).toBe('https://app.orchly.ai');
  });

  it('never falls back to Orchly Cloud on another install', () => {
    expect(appReturnOrigin('https://app.orchly.ai', { NEXT_PUBLIC_APP_URL: 'https://orchly.example.com' })).toBe('https://orchly.example.com');
  });

  it('accepts a configured app URL, as an origin', () => {
    const env = { NEXT_PUBLIC_APP_URL: 'https://staging.orchly.ai/some/path' };
    expect(allowedAppOrigins(env)).toContain('https://staging.orchly.ai');
    expect(appReturnOrigin('https://staging.orchly.ai', env)).toBe('https://staging.orchly.ai');
  });

  it.each([
    'https://evil.test',
    'https://app.orchly.ai.evil.test',
    'http://app.orchly.ai',
    'http://localhost:4000',
    'not a url',
    '',
    null,
  ])('falls back for %s', (candidate) => {
    expect(appReturnOrigin(candidate, cloud)).toBe('https://app.orchly.ai');
  });

  it('falls back to the configured app URL rather than production', () => {
    expect(appReturnOrigin('https://evil.test', { NEXT_PUBLIC_APP_URL: 'https://staging.orchly.ai' })).toBe('https://staging.orchly.ai');
  });

  it('ignores a malformed env value', () => {
    expect(allowedAppOrigins({ NEXT_PUBLIC_APP_URL: '::nope' })).toEqual(['http://localhost:3000']);
  });
});
