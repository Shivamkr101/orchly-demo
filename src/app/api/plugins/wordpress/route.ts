import { NextResponse } from 'next/server';
import { authorizeIntegration } from '@/lib/ai-traffic/integration-auth';
import { generatePluginKey, pluginKeyId, REQUIRED_PLUGIN_API_VERSION } from '@/lib/wordpress/connection';
import { compareVersions, readPluginMeta } from '@/lib/wordpress/package';
import type { WordPressConnectionConfig } from '@/lib/wordpress/types';
import { sealSecretRow } from '@/lib/crypto/connection-secrets';
import { log } from '@/lib/log';
import { type Db, toJson } from '@/lib/supabase/db';
import { route } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The WordPress connection for a workspace, from the Orchly side.
 *
 *   GET     status of the connection, as the plugin last reported it
 *   POST    generate a key, or rotate it (the key is returned once and never again)
 *   DELETE  revoke the key and deactivate the connection
 *
 * Every method authenticates the session and the workspace membership; writes also need edit
 * access, because the key this mints can write to the workspace's site.
 */

interface ConnectionRow {
  id: string;
  config: WordPressConnectionConfig | null;
  is_active: boolean;
  provider_category: string | null;
  secret_id: string | null;
}

export type WordPressConnectionSummary = ReturnType<typeof summarize>;

function summarize(row: ConnectionRow) {
  const cfg = row.config ?? {};
  const latest = readPluginMeta().version;
  const connected = cfg.status === 'connected';
  return {
    id: row.id,
    status: !connected ? ('pending' as const) : (cfg.apiVersion ?? 0) < REQUIRED_PLUGIN_API_VERSION ? ('outdated' as const) : ('connected' as const),
    siteUrl: connected ? cfg.siteUrl ?? null : null,
    pluginVersion: connected ? cfg.pluginVersion ?? null : null,
    updateAvailable: connected && !!cfg.pluginVersion && compareVersions(latest, cfg.pluginVersion) > 0,
    seoPlugin: connected ? cfg.seoPlugin ?? null : null,
    cachePlugin: connected ? cfg.cachePlugin ?? null : null,
    capabilities: connected ? cfg.capabilities ?? [] : [],
    reachable: connected ? cfg.reachable ?? null : null,
    reachError: connected ? cfg.reachError ?? null : null,
    lastSeenAt: cfg.lastSeenAt ?? null,
    connectedAt: connected ? cfg.connectedAt ?? null : null,
  };
}

async function loadRow(admin: Db, workspaceId: string): Promise<ConnectionRow | null> {
  const { data } = await admin
    .from('connections')
    .select('id, config, is_active, provider_category, secret_id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'wordpress')
    .maybeSingle();
  return (data as ConnectionRow | null) ?? null;
}

const isLive = (row: ConnectionRow | null): row is ConnectionRow =>
  !!row && row.is_active && row.provider_category === 'plugin' && !!row.secret_id;

export const GET = route({ access: 'public' }, async ({ req: request }) => {
  const auth = await authorizeIntegration({ slug: request.nextUrl.searchParams.get('workspaceSlug') }, { write: false });
  if (auth instanceof NextResponse) return auth;

  try {
    const row = await loadRow(auth.admin, auth.workspaceId);
    return NextResponse.json({
      connection: isLive(row) ? summarize(row) : null,
      plugin: { latestVersion: readPluginMeta().version, downloadUrl: '/api/plugins/wordpress/download' },
    });
  } catch (e) {
    void log.error('Reading the WordPress connection failed', e);
    return NextResponse.json({ error: 'Could not load the WordPress connection.' }, { status: 500 });
  }
});

export const POST = route({ access: 'public' }, async ({ req: request }) => {
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== 'generate' && action !== 'rotate') {
    return NextResponse.json({ error: 'action must be "generate" or "rotate".' }, { status: 400 });
  }
  const auth = await authorizeIntegration({ slug: typeof body?.workspaceSlug === 'string' ? body.workspaceSlug : null }, { write: true });
  if (auth instanceof NextResponse) return auth;
  const { admin, workspaceId, userId } = auth;

  try {
    const existing = await loadRow(admin, workspaceId);
    if (action === 'generate' && isLive(existing)) {
      return NextResponse.json(
        { error: 'This workspace already has a WordPress key. Rotate it to get a new one; the old key stops working.', code: 'key_exists' },
        { status: 409 },
      );
    }

    const apiKey = generatePluginKey();

    // One secret per connection, updated in place on rotate so the old key stops matching at once.
    let secretId: string | null = null;
    if (existing?.secret_id) {
      // Stored encrypted and bound to this row (SEC-12); the hash keeps it findable.
      const { id: _id, ...sealed } = sealSecretRow(apiKey, existing.secret_id);
      const { data: updated, error } = await admin
        .from('secrets')
        .update({ ...sealed, provider: 'wordpress', key_name: 'plugin_api_key', updated_at: new Date().toISOString() })
        .eq('id', existing.secret_id)
        .eq('workspace_id', workspaceId)
        .select('id');
      if (error) throw error;
      secretId = (updated as { id: string }[] | null)?.[0]?.id ?? null;
    }
    let createdSecret = false;
    if (!secretId) {
      const { data: inserted, error } = await admin
        .from('secrets')
        .insert({ ...sealSecretRow(apiKey), workspace_id: workspaceId, provider: 'wordpress', key_name: 'plugin_api_key', created_by: userId })
        .select('id')
        .single();
      if (error || !inserted) throw error ?? new Error('secret insert returned nothing');
      secretId = (inserted as { id: string }).id;
      createdSecret = true;
    }

    // A new key means the plugin has to connect again with it. Site facts from a real handshake are
    // kept for display; a guessed siteUrl from the old flow (no status) is dropped.
    // Credentials from the removed application-password mode are dropped, never carried forward.
    const { username: _u, application_password: _p, site_url: _s, ...previous } =
      (existing?.config ?? {}) as WordPressConnectionConfig & Record<string, unknown>;
    // keyId lets a signed request name its connection without sending the key. A new key, a new id,
    // so requests signed with the old key stop matching the moment this is saved.
    const keyId = pluginKeyId(apiKey);
    const config: WordPressConnectionConfig = previous.status ? { ...previous, status: 'pending', keyId } : { status: 'pending', keyId };

    let row: ConnectionRow;
    if (existing) {
      const { data, error } = await admin
        .from('connections')
        .update({
          provider_category: 'plugin',
          integration_type: 'api_key',
          is_active: true,
          secret_id: secretId,
          config: toJson(config),
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select('id, config, is_active, provider_category, secret_id')
        .single();
      if (error || !data) throw error ?? new Error('connection update returned nothing');
      row = data as ConnectionRow;
    } else {
      const { data, error } = await admin
        .from('connections')
        .insert({
          workspace_id: workspaceId,
          provider: 'wordpress',
          provider_category: 'plugin',
          integration_type: 'api_key',
          name: 'WordPress',
          config: toJson(config),
          secret_id: secretId,
          is_active: true,
        })
        .select('id, config, is_active, provider_category, secret_id')
        .single();
      if (error || !data) {
        if (createdSecret) await admin.from('secrets').delete().eq('id', secretId);
        if ((error as { code?: string } | null)?.code === '23505') {
          return NextResponse.json({ error: 'Someone else just set up WordPress for this workspace. Reload and try again.' }, { status: 409 });
        }
        throw error ?? new Error('connection insert returned nothing');
      }
      row = data as ConnectionRow;
    }

    return NextResponse.json({ apiKey, connection: summarize(row) });
  } catch (e) {
    void log.error('POST failed', e);
    return NextResponse.json({ error: 'Could not create a WordPress key. Try again.' }, { status: 500 });
  }
});

export const DELETE = route({ access: 'public' }, async ({ req: request }) => {
  const auth = await authorizeIntegration({ slug: request.nextUrl.searchParams.get('workspaceSlug') }, { write: true });
  if (auth instanceof NextResponse) return auth;
  const { admin, workspaceId } = auth;

  try {
    const existing = await loadRow(admin, workspaceId);
    if (!existing) return NextResponse.json({ ok: true });

    const { error } = await admin
      .from('connections')
      .update({
        is_active: false,
        secret_id: null,
        config: toJson({ ...(existing.config ?? {}), status: 'disconnected' }),
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
    if (error) throw error;

    // Deleting the secret is what revokes the key: the plugin's next call no longer matches anything.
    if (existing.secret_id) {
      await admin.from('secrets').delete().eq('id', existing.secret_id).eq('workspace_id', workspaceId);
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    void log.error('Disconnecting WordPress failed', e);
    return NextResponse.json({ error: 'Could not disconnect WordPress. Try again.' }, { status: 500 });
  }
});
