/**
 * Server-side session and workspace bootstrap for the [workspaceSlug] layout: the JWT is verified
 * locally and one embedded query answers what would be four serial client round trips. Optimistic:
 * an unverifiable token returns user: null and the client boot takes over. No server-side refresh,
 * because Supabase rotates refresh tokens and this place cannot persist the new cookies.
 */

import { publicEnv } from '@/lib/public-env';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { log } from '@/lib/log';
import type { Tables } from '@/types/database';

export type BootUser = {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
};

/** A workspace row with its brand profile's fields merged on, as the client store holds it. */
export type BootWorkspace = Tables<'workspaces'> & {
  primary_brand_name: string | null;
  primary_brand_domain: string | null;
  company_url: string | null;
  primary_market: string | null;
  primary_language: string | null;
};

export type WorkspaceBoot = {
  user: BootUser | null;
  workspaces: BootWorkspace[];
};

/**
 * Per-lambda-instance cache, same shape and reasoning as the membership cache in
 * src/lib/gsc/dashboard.ts: a hard load fans out RSC requests for the layout and the
 * sidebar prefetches; 30s means that burst costs one query.
 */
const BOOT_TTL_MS = 30_000;
const bootCache = new Map<string, { workspaces: BootWorkspace[]; expires: number }>();

export async function loadWorkspaceBoot(): Promise<WorkspaceBoot> {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    publicEnv().supabaseUrl,
    publicEnv().supabaseKey,
    { cookies: { get: (n: string) => cookieStore.get(n)?.value, set: () => {}, remove: () => {} } },
  );

  // Local JWT verification via the cached JWKS: ~0 network. No getUser fallback here on
  // purpose; see the header comment.
  let user: BootUser | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (claims?.sub) {
      user = {
        id: claims.sub,
        email: claims.email,
        user_metadata: claims.user_metadata ?? {},
        app_metadata: claims.app_metadata ?? {},
      };
    }
  } catch {
    // Unverifiable token: fall through to the client boot.
  }
  if (!user) return { user: null, workspaces: [] };

  const hit = bootCache.get(user.id);
  if (hit && hit.expires > Date.now()) return { user, workspaces: hit.workspaces };

  // One query answers membership + workspace list + brand enrichment. brand_profiles is
  // one-to-one on workspace_id (upserted with onConflict: workspace_id), but PostgREST may
  // hand it back as an array; both shapes are handled below.
  const admin = getSupabaseAdmin();
  const { data: rows, error } = await admin
    .from('workspaces')
    .select('*, workspace_members!inner(user_id, role), brand_profiles(brand_name, brand_url, primary_market, primary_language)')
    .eq('workspace_members.user_id', user.id);

  if (error) {
    // Transient failure: hand the client an empty list WITHOUT caching it, so the client
    // store's own retrying load path takes over exactly as before.
    log.warn('workspace query failed (client boot takes over)', { detail: error.message });
    return { user, workspaces: [] };
  }

  const workspaces = (rows ?? []).map((ws): BootWorkspace => {
    const bp = Array.isArray(ws.brand_profiles) ? ws.brand_profiles[0] : ws.brand_profiles;
    const { brand_profiles: _bp, workspace_members: _m, ...rest } = ws;
    return {
      ...rest,
      primary_brand_name: bp?.brand_name ?? null,
      primary_brand_domain: bp?.brand_url ?? null,
      company_url: bp?.brand_url ?? null,
      primary_market: bp?.primary_market ?? null,
      primary_language: bp?.primary_language ?? null,
    };
  });

  bootCache.set(user.id, { workspaces, expires: Date.now() + BOOT_TTL_MS });
  return { user, workspaces };
}
