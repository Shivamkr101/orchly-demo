import { describe, expect, it } from 'vitest';
import { classifyConnectionProblem } from '../lib/connection-problem';

describe('connection problems', () => {
  it('reads an expired or revoked sign-in as a reconnect', () => {
    // The Bing failure from 2 Oct 2026, verbatim.
    expect(classifyConnectionProblem('bing_webmaster_tools', 'Bing token refresh 400: {"error":"invalid_grant","error_description":"Refresh token is invalid or expired."} (must reconnect Bing Webmaster Tools)'))
      .toMatchObject({ provider: 'bing_webmaster_tools', action: 'reconnect' });
    expect(classifyConnectionProblem('google_search_console', 'Request failed with status 401 Unauthorized')?.action).toBe('reconnect');
  });

  it('reads a missing connection as a connect', () => {
    expect(classifyConnectionProblem('wordpress', 'WordPress is not connected.')?.action).toBe('connect');
  });

  it('leaves ordinary failures alone', () => {
    expect(classifyConnectionProblem('google_search_console', 'Rate limit exceeded, try again in a minute')).toBeNull();
  });
});
