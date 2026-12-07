/**
 * SCL-09, the rule: an API route that holds a service-role (RLS-bypassing) client must also prove who is
 * calling. Static, deliberately blunt: the route has to mention at least one known auth or tenancy
 * check, or be allowlisted with a reason. It cannot prove the check runs before the admin query, only
 * that the route was written with one in mind; that catches a new route that reaches for
 * getSupabaseAdmin() and trusts a workspaceId from the body. route-auth.test.ts applies it to the
 * community routes; paid routes are checked beside their code.
 */
import fs from 'node:fs';
import path from 'node:path';

export const API_DIR = path.resolve(import.meta.dirname, '../../app/api');

/** Signs a route holds a service-role client. */
const ADMIN_CLIENT = [
  /\bgetSupabaseAdmin\b/,
  /\bcreateAdminClient\b/,
  /\bSUPABASE_SERVICE_ROLE_KEY\b/,
  /['"]@\/lib\/supabase\/(lazy-admin|admin|service-role)['"]/,
];

/** Helpers that on their own authenticate the caller and scope them to a tenant (or a system role). */
const AUTH_HELPERS = [
  // Workspace membership / tenancy resolvers
  /\bresolveWorkspace\w*\s*\(/,
  /\bgetWorkspaceContext\s*\(/,
  /\brequireMember\s*\(/,
  /\bshoppingContextFor\s*\(/,
  /\bauthorizeIntegration\s*\(/,
  // App owner (internal admin pages)
  /\bisAppOwner\s*\(/,
  // Webhooks
  /\bverify\w*Signature\w*\s*\(/,
  /\bvalidateEvent\s*\(/,
  /\bnew Webhook\s*\(/,
  // Shared-secret header compared in constant time (agent triggers, service-to-service calls)
  /\b(safeEqual|timingSafeEqual)\s*\(/,
  // WordPress plugin, public API keys, Inngest
  /\bauthenticatePluginRequest\s*\(/,
  // AI-traffic trackers: a plugin signature or an X-API-Key (src/lib/ai-traffic/track-connection.ts)
  /\bauthenticateTrackRequest\s*\(/,
  /from ['"]@\/lib\/api\/(auth|pipeline|router|mcp\/server)['"]/,
  /from ['"]inngest\/next['"]/,
  // OAuth callbacks: signed state
  /\bverify\w*State\s*\(/,
];

/** A session check counts only together with a membership or org-admin check in the same file. */
const SESSION = /\b(createAuthenticatedClient|createStrictlyAuthenticatedClient|authenticatedUserId)\s*\(|\bauth\.(getUser|getClaims)\s*\(/;
const MEMBERSHIP = /from\(\s*['"](workspace_members|organization_members)['"]\s*\)|\bworkspace_members\(|\bisOrgAdmin\s*\(|\bis_user_org_admin\b/;

/** Comments mention helpers they do not call; strip them so they cannot satisfy the check. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** route() authenticates every access level but 'public' (src/lib/route). */
const ROUTE_HELPER = /\broute\(\s*\{/;
const PUBLIC_ROUTE = /\baccess:\s*['"]public['"]/;

export function routeAuthVerdict(source: string): 'no-admin' | 'ok' | 'missing' {
  const code = stripComments(source);
  if (!ADMIN_CLIENT.some((re) => re.test(code))) return 'no-admin';
  if (ROUTE_HELPER.test(code) && !PUBLIC_ROUTE.test(code)) return 'ok';
  if (AUTH_HELPERS.some((re) => re.test(code))) return 'ok';
  if (SESSION.test(code) && MEMBERSHIP.test(code)) return 'ok';
  return 'missing';
}


/** Every file named `name` under `dir`, as paths relative to API_DIR. */
export function routeFiles(name: RegExp, dir = API_DIR): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...routeFiles(name, full));
    else if (name.test(entry.name)) out.push(path.relative(API_DIR, full).split(path.sep).join('/'));
  }
  return out;
}
