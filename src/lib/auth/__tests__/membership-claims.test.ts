import { describe, expect, it } from 'vitest';
import { claimedWorkspaceRole, revokedAt } from '../membership-claims';

const iat = 1_790_000_000; // seconds
const claims = { sub: 'u', iat, workspace_ids: ['ws-a', 'ws-b'], workspace_admin_ids: ['ws-a'] };

describe('claimedWorkspaceRole', () => {
  it('vouches for listed workspaces with the role the token carries', () => {
    expect(claimedWorkspaceRole(claims, 'ws-a', null)).toBe('admin');
    expect(claimedWorkspaceRole(claims, 'ws-b', null)).toBe('editor');
  });

  it('does not vouch for an unlisted workspace (the caller then asks Postgres)', () => {
    expect(claimedWorkspaceRole(claims, 'ws-c', null)).toBeNull();
  });

  it('does not vouch without the hook claims, an iat, or a readable revocation stamp', () => {
    expect(claimedWorkspaceRole({ sub: 'u', iat }, 'ws-a', null)).toBeNull();
    expect(claimedWorkspaceRole({ ...claims, iat: undefined }, 'ws-a', null)).toBeNull();
    expect(claimedWorkspaceRole({ ...claims, workspace_ids: 'ws-a' }, 'ws-a', null)).toBeNull();
    expect(claimedWorkspaceRole(claims, 'ws-a', undefined)).toBeNull();
    expect(claimedWorkspaceRole(null, 'ws-a', null)).toBeNull();
  });

  it('does not vouch for a token issued at or before a revocation', () => {
    expect(claimedWorkspaceRole(claims, 'ws-a', iat * 1000)).toBeNull();
    expect(claimedWorkspaceRole(claims, 'ws-a', iat * 1000 + 1)).toBeNull();
    expect(claimedWorkspaceRole(claims, 'ws-a', iat * 1000 - 1)).toBe('admin');
  });
});

describe('revokedAt', () => {
  it('reads a stamp stored as a number or a string, and null when absent', () => {
    expect(revokedAt(null)).toBeNull();
    expect(revokedAt(undefined)).toBeNull();
    expect(revokedAt(123)).toBe(123);
    expect(revokedAt('456')).toBe(456);
    expect(revokedAt('x')).toBeNull();
  });
});
