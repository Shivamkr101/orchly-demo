/**
 * The daily install ping. A self-hosted install tells Orchly Cloud that it exists: a random
 * install id, the version, which code it runs, how it is deployed, the domain it answers on, and how
 * many workspaces, users and tracked prompts it has. Never customer data, prompts, answers, emails or
 * keys. On by default; ORCHLY_TELEMETRY_DISABLED=1 turns it off. Orchly Cloud itself never pings.
 * The receiving end is /api/telemetry/install on Orchly Cloud.
 */
import { z } from 'zod';
import { BUILD } from '@edition/build';
import { appUrl } from '@/lib/app-url';
import { editionFrom } from '@/lib/edition';
import { onWorkers } from '@/lib/runtime';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import packageJson from '../../../package.json';

const INSTALL_PING_URL = 'https://app.orchly.ai/api/telemetry/install';

export const installPingSchema = z.object({
  install_id: z.string().uuid(),
  version: z.string().min(1).max(40),
  edition: z.enum(['community', 'enterprise']),
  deploy_path: z.enum(['docker', 'vercel', 'cloudflare', 'other']),
  domain: z.string().min(1).max(253),
  workspaces: z.number().int().min(0),
  users: z.number().int().min(0),
  tracked_prompts: z.number().int().min(0),
});

export type InstallPing = z.infer<typeof installPingSchema>;

/** On for every self-hosted install unless ORCHLY_TELEMETRY_DISABLED is set; never on Orchly Cloud. */
export function telemetryEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (editionFrom(env.NEXT_PUBLIC_ORCHLY_EDITION) === 'cloud') return false;
  return !['1', 'true', 'yes'].includes(env.ORCHLY_TELEMETRY_DISABLED?.trim().toLowerCase() ?? '');
}

/** How this install is deployed. The Docker image sets ORCHLY_DEPLOY_PATH=docker. */
export function deployPath(env: Record<string, string | undefined> = process.env): InstallPing['deploy_path'] {
  if (onWorkers()) return 'cloudflare';
  if (env.VERCEL === '1') return 'vercel';
  return env.ORCHLY_DEPLOY_PATH?.trim() === 'docker' ? 'docker' : 'other';
}

/** A count query's result, or a thrown error naming what was counted. */
function counted(what: string, res: { count: number | null; error: { message: string } | null }): number {
  if (res.error) throw new Error(`install ping: counting ${what} failed: ${res.error.message}`);
  return res.count ?? 0;
}

/** The ping this install would send now, or null when it has no install id (not a self-hosted install). */
export async function buildInstallPing(): Promise<InstallPing | null> {
  const db = getSupabaseAdmin();
  const { data, error } = await db.from('instance_settings').select('install_id').eq('id', true).maybeSingle();
  if (error) throw new Error(`install ping: reading instance_settings failed: ${error.message}`);
  const installId = data?.install_id;
  if (!installId) return null;

  const head = { count: 'exact', head: true } as const;
  const [workspaces, users, trackedPrompts] = await Promise.all([
    db.from('workspaces').select('*', head).then((r) => counted('workspaces', r)),
    db.from('profiles').select('*', head).then((r) => counted('users', r)),
    db.from('ai_prompts').select('*', head).eq('enabled', true).then((r) => counted('tracked prompts', r)),
  ]);
  return installPingSchema.parse({
    install_id: installId,
    version: packageJson.version,
    edition: BUILD,
    deploy_path: deployPath(),
    domain: new URL(appUrl()).hostname,
    workspaces,
    users,
    tracked_prompts: trackedPrompts,
  });
}

export async function sendInstallPing(ping: InstallPing): Promise<void> {
  const res = await fetch(INSTALL_PING_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ping),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`install ping refused with HTTP ${res.status}`);
}
