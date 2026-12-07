import { RouteError } from '@/lib/route/error';
import { openConnection, openSecretValue } from '@/lib/crypto/connection-secrets';
import type { Json } from '@/types/database';
import type { Db } from '@/lib/supabase/db';

/** A JSON column as an object, or null when it holds anything else. */
const objectOrNull = (v: Json | null): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : null;

export interface MemberConnection {
  id: string;
  provider: string;
  config: Record<string, unknown> | null;
  oauth_data: Record<string, unknown> | null;
  /** The connection's secrets row, decrypted, when it has one. */
  secret: string | null;
}

/**
 * The active `provider` connection `connectionId` in `workspaceId`, with its credentials decrypted.
 * The caller has proven membership (route()); the connection must belong to that workspace, so an id
 * in a request body cannot reach another tenant's credentials.
 */
export async function workspaceConnection(db: Db, workspaceId: string, connectionId: string, provider: string): Promise<MemberConnection> {
  const { data: row } = await db
    .from('connections')
    .select('id, provider, config, oauth_data, secret_id')
    .eq('id', connectionId)
    .eq('workspace_id', workspaceId)
    .eq('provider', provider)
    .eq('is_active', true)
    .maybeSingle();
  if (!row) throw new RouteError(400, 'Connection not found or inactive');

  let secret: string | null = null;
  if (row.secret_id) {
    const { data: s } = await db.from('secrets').select('secret_value').eq('id', row.secret_id).maybeSingle();
    secret = openSecretValue(row.secret_id, s?.secret_value);
  }
  const opened = openConnection(row);
  return { id: opened.id, provider: opened.provider, config: objectOrNull(opened.config), oauth_data: objectOrNull(opened.oauth_data), secret };
}
