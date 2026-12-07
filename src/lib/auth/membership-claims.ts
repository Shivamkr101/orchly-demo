/**
 * Workspace membership carried in the access token (custom_access_token_hook): `workspace_ids`,
 * `workspace_admin_ids`, `org_ids`. Claims only ever ALLOW without a membership query, never deny;
 * a missing workspace falls through to Postgres. A token issued before the user's `wsrev` stamp in
 * Redis is not trusted, and without Redis claims are not used. docs/platform/authentication.md.
 */

export interface MembershipClaims {
  sub?: string;
  iat?: number;
  workspace_ids?: unknown;
  workspace_admin_ids?: unknown;
  org_ids?: unknown;
}

/** How long a revocation stamp must outlive the change: the longest an access token can live. */
export const REVOCATION_TTL_SECONDS = 2 * 60 * 60;

export const revocationKey = (userId: string) => `wsrev:${userId}`;

function idList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter((v): v is string => typeof v === 'string');
}

/** A revocation stamp as stored (ms epoch, possibly serialised as a string); null when absent. */
export function revokedAt(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * The workspace role the token vouches for, or null when it does not vouch.
 *
 * `revoked` is the user's revocation stamp: null means "read, and there is none"; pass `undefined`
 * when it could not be read, which disables the claim.
 */
export function claimedWorkspaceRole(
  claims: MembershipClaims | null | undefined,
  workspaceId: string,
  revoked: number | null | undefined,
): 'admin' | 'editor' | null {
  if (!claims || revoked === undefined) return null;
  const ids = idList(claims.workspace_ids);
  if (!ids || !ids.includes(workspaceId)) return null;
  const iat = typeof claims.iat === 'number' ? claims.iat * 1000 : null;
  if (iat === null) return null;
  if (revoked !== null && iat <= revoked) return null;
  return idList(claims.workspace_admin_ids)?.includes(workspaceId) ? 'admin' : 'editor';
}
