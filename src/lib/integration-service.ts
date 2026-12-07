import type { Tables } from '@/types/database';

/**
 * The shape of a `connections` row as the integrations settings page reads it: the generated row
 * type, with the jsonb columns read as plain objects. The browser only reads this shape; connection
 * reads and writes are server-only.
 */
export type Connection = Omit<
  Tables<'connections'>,
  'config' | 'oauth_data' | 'owner_key' | 'token_expires_at' | 'tool_permissions' | 'tools_snapshot' | 'status' | 'transport'
> & {
  config: Record<string, unknown> | null;
  /** Never read by the browser: the column holds OAuth tokens and is not selectable from it. */
  oauth_data?: never;
  /** Whether it works (migration 20261123105412): needs_reauth means someone has to sign in again. */
  status: 'active' | 'needs_reauth' | 'error' | string;
  transport: 'native' | 'mcp' | string;
};

/**
 * The connections columns the browser may select. oauth_data (OAuth tokens) is left out on purpose:
 * migration 20260930000310 revokes it from the anon and authenticated roles, so `select('*')` from
 * the browser fails once that is applied. Use this list instead.
 */
export const CONNECTION_BROWSER_COLUMNS =
  'id, workspace_id, provider, name, config, is_active, last_used_at, created_at, updated_at, integration_type, provider_category, description, features, is_default, usage_count, secret_id, owner_user_id, connected_by, transport, status, status_detail, status_changed_at, account_label, tools_synced_at';
