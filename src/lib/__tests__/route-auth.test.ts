import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { API_DIR, routeAuthVerdict, routeFiles } from './route-auth-rule';

/**
 * Community routes that are intentionally public or authorized another way. Paths are relative to
 * src/app/api. Keep this short; each entry needs a reason a reviewer can check.
 */
const ALLOWLIST: Record<string, string> = {
  'shared-reports/[token]/route.ts': 'public share link: the unguessable share_token is the credential',
  'shared-reports/[token]/data/route.ts': 'public share link: the unguessable share_token is the credential',
  'shared-reports/[token]/pdf/route.ts': 'public share link: the unguessable share_token is the credential',
  'unsubscribe/route.ts': 'email unsubscribe: the per-recipient unsubscribe_token is the credential',
  'instance/signup/route.ts': 'GET says only whether signups are open (and whether the caller owns the install); PATCH checks the owner against a live session',
};

const source = (rel: string) => {
  const file = path.join(API_DIR, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};

describe('route auth static check (SCL-09)', () => {
  const routes = routeFiles(/^route\.tsx?$/);

  it('finds the API routes', () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  it('every route holding a service-role client also authenticates the caller', () => {
    const missing = routes.filter((r) => !(r in ALLOWLIST) && routeAuthVerdict(source(r) ?? '') === 'missing');
    expect(missing, `Routes use an admin client with no recognised auth check. Add one, or allowlist with a reason:\n${missing.join('\n')}`).toEqual([]);
  });

  it('allowlist has no stale entries', () => {
    const stale = Object.keys(ALLOWLIST).filter((r) => {
      const code = source(r);
      return code === null || routeAuthVerdict(code) !== 'missing';
    });
    expect(stale, `Allowlisted routes that no longer need it (remove them):\n${stale.join('\n')}`).toEqual([]);
  });
  it('the rule itself', () => {
    const admin = "import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';\n";
    expect(routeAuthVerdict('export const x = 1;')).toBe('no-admin');
    expect(routeAuthVerdict(admin + 'const db = getSupabaseAdmin();')).toBe('missing');
    expect(routeAuthVerdict(admin + 'const ctx = await resolveWorkspace(req);')).toBe('ok');
    expect(routeAuthVerdict(admin + '// resolveWorkspace(req) is not called here')).toBe('missing');
    expect(routeAuthVerdict(admin + 'await createAuthenticatedClient();')).toBe('missing');
    expect(routeAuthVerdict(admin + "await createAuthenticatedClient(); c.from('workspace_members')")).toBe('ok');
    expect(routeAuthVerdict("createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!)")).toBe('missing');
  });
});
