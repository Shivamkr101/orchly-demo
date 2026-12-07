import { describe, expect, it } from 'vitest';
import { appOwnerEmails } from '../app-owner';

describe('appOwnerEmails', () => {
  it('reads the server-only variable, lowercased', () => {
    expect(appOwnerEmails({ APP_OWNER_EMAILS: ' A@x.com, b@y.com ' })).toEqual(['a@x.com', 'b@y.com']);
  });

  it('falls back to the old public name during the move', () => {
    expect(appOwnerEmails({ NEXT_PUBLIC_APP_OWNER_EMAILS: 'old@x.com' })).toEqual(['old@x.com']);
    expect(appOwnerEmails({ APP_OWNER_EMAILS: 'new@x.com', NEXT_PUBLIC_APP_OWNER_EMAILS: 'old@x.com' })).toEqual(['new@x.com']);
  });

  it('has no hardcoded owner', () => {
    expect(appOwnerEmails({})).toEqual([]);
  });
});
