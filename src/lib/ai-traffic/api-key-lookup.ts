/**
 * Finds the secret a tracking API key (X-API-Key) belongs to. PostgREST filters travel in the URL and
 * Supabase logs every URL, so `.eq('secret_value', key)` would log the live key. The match is on
 * `secrets.secret_hash` (SHA-256) instead; a hash in a log line reveals nothing.
 */
import { createHash } from 'crypto'
import type { Db } from '@/lib/supabase/db'

/** sha256(key) as lowercase hex; identical to Postgres encode(digest(key, 'sha256'), 'hex'). */
export function hashIntegrationApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex')
}

export interface SecretMatch {
  id: string
  workspace_id: string | null
}

/**
 * The one secret whose value is `apiKey`, or null. Two matches count as none: a key must never be
 * ambiguous about which workspace it authenticates.
 */
export async function findSecretByApiKey(
  db: Db,
  apiKey: string,
): Promise<{ data: SecretMatch | null; error: unknown }> {
  const { data, error } = await db
    .from('secrets')
    .select('id, workspace_id')
    .eq('secret_hash', hashIntegrationApiKey(apiKey))
    .limit(2)
  if (error) return { data: null, error }
  const rows = (data ?? []) as SecretMatch[]
  return { data: rows.length === 1 ? rows[0] : null, error: null }
}
