import { publicEnv } from '@/lib/public-env';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { pluginTrackingRules } from '@/lib/ai-traffic/patterns';
import { authenticatePluginRequest, normalizeSite, pluginAuthError } from '@/lib/wordpress/connection';
import { bareHost } from '@/lib/url';
import { pluginEndpoint, pluginRoute } from '@/lib/wordpress/client';
import { assertPublicUrl, privateHostsAllowed } from '@/lib/wordpress/network';
import { safeFetch } from '@/lib/security/safe-fetch';
import { signedHeaders } from '@/lib/wordpress/signature';
import type { Capability, PluginStatus, WordPressConnectionConfig } from '@/lib/wordpress/types';
import { toJson } from '@/lib/supabase/json';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import { route } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/plugins/wordpress/handshake
 *
 * The plugin calls this when a key is saved in WordPress, when an administrator clicks Check again,
 * and once a day. It tells Orchly what the site is and what the installed build can do; Orchly
 * answers with the workspace, whether it can reach the site back, and the current tracking patterns.
 *
 * This is the only place `connections.config` for WordPress is written from, so every fact Orchly
 * holds about a site comes from the site rather than from a guess.
 */

const SEO_PLUGIN_COLUMN: Record<string, string | null> = {
  yoast: 'yoast', rankmath: 'rankmath', aioseo: 'aioseo', seopress: 'seopress', tsf: 'tsf', core: null,
};

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

async function checkReachable(restUrl: string, key: string): Promise<{ ok: boolean; error: string | null }> {
  const url = pluginEndpoint(restUrl, 'status');
  try {
    await assertPublicUrl(url);
    const res = await safeFetch(
      url,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Orchly (+https://orchly.ai)',
          ...signedHeaders(key, { method: 'GET', path: pluginRoute('status') }),
        },
        redirect: 'manual',
      },
      { timeoutMs: 10_000, allowPrivate: privateHostsAllowed() },
    );
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, error: `The site redirected Orchly to ${res.headers.get('location') ?? 'another address'}.` };
    }
    const json = await res.json().catch(() => null);
    if (res.ok && typeof json?.api_version === 'number') return { ok: true, error: null };
    if (typeof json?.message === 'string') return { ok: false, error: json.message };
    return { ok: false, error: res.status === 403 ? 'The request was blocked (HTTP 403).' : `The site answered HTTP ${res.status}.` };
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return { ok: false, error: 'The site did not answer within 10 seconds.' };
    return { ok: false, error: errorMessage(e, 'The site could not be reached.') };
  }
}

export const POST = route({ access: 'public' }, async ({ req: request }) => {
  const admin = getSupabaseAdmin();
  // The signature covers the exact bytes sent, so the body is read as text before it is parsed.
  const raw = await request.text();
  const auth = await authenticatePluginRequest(admin, request, raw);
  if (!auth.ok) return NextResponse.json({ error: pluginAuthError(auth.reason) }, { status: 401 });
  const { plugin, key } = auth;

  let body: Partial<PluginStatus> | null = null;
  try {
    body = JSON.parse(raw) as Partial<PluginStatus>;
  } catch {
    body = null;
  }
  if (!body || !isHttpUrl(body.site_url) || !isHttpUrl(body.rest_url) || typeof body.api_version !== 'number' || typeof body.plugin_version !== 'string') {
    return NextResponse.json({ error: 'The plugin sent an incomplete handshake. Update the Orchly plugin.' }, { status: 400 });
  }
  if (bareHost(body.rest_url) !== bareHost(body.site_url)) {
    return NextResponse.json({ error: 'The plugin reported a REST address on a different host from the site.' }, { status: 400 });
  }

  const previous = plugin.config;
  if (previous.status === 'connected' && previous.siteUrl && normalizeSite(previous.siteUrl) !== normalizeSite(body.site_url)) {
    return NextResponse.json(
      {
        error:
          `This key is connected to ${bareHost(previous.siteUrl)}. To connect ${bareHost(body.site_url)} instead, ` +
          'disconnect WordPress in Orchly and generate a new key. A staging copy needs its own key.',
      },
      { status: 409 },
    );
  }

  try {
    const reach = await checkReachable(body.rest_url, key);
    const now = new Date().toISOString();
    const capabilities = (Array.isArray(body.capabilities) ? body.capabilities : []).filter((c): c is Capability => typeof c === 'string');

    const config: WordPressConnectionConfig = {
      status: 'connected',
      // Set when the key was generated; requests find their connection by it.
      keyId: previous.keyId,
      siteUrl: body.site_url,
      restUrl: body.rest_url,
      adminUrl: isHttpUrl(body.admin_url) ? body.admin_url : undefined,
      pluginVersion: body.plugin_version,
      apiVersion: body.api_version,
      wpVersion: typeof body.wp_version === 'string' ? body.wp_version : undefined,
      phpVersion: typeof body.php_version === 'string' ? body.php_version : undefined,
      seoPlugin: body.seo_plugin,
      seoPlugins: Array.isArray(body.seo_plugins) ? body.seo_plugins : [],
      cachePlugin: typeof body.cache_plugin === 'string' ? body.cache_plugin : null,
      capabilities,
      postTypes: Array.isArray(body.post_types) ? body.post_types : [],
      robotsTxt: body.robots_txt,
      redirectCount: typeof body.redirect_count === 'number' ? body.redirect_count : 0,
      tracking: body.tracking,
      seoOutput: body.seo_output !== false,
      permissions: body.permissions && typeof body.permissions === 'object' ? body.permissions : undefined,
      acf: typeof body.acf === 'string' ? body.acf : null,
      blogPublic: body.blog_public !== false,
      connectedAt: previous.status === 'connected' && previous.connectedAt ? previous.connectedAt : now,
      lastSeenAt: now,
      reachable: reach.ok,
      reachError: reach.error,
    };

    // Conditioned on the secret the key matched: the reachability check above can take seconds, and a
    // key rotated or revoked in that window must not be overwritten back to connected.
    const { data: updated, error: updateError } = await admin
      .from('connections')
      .update({ config: toJson(config), name: `WordPress - ${bareHost(body.site_url)}`, last_used_at: now, updated_at: now })
      .eq('id', plugin.connectionId)
      .eq('secret_id', plugin.secretId)
      .eq('is_active', true)
      .select('id');
    if (updateError) throw updateError;
    if (!updated?.length) {
      return NextResponse.json(
        { error: 'This key was replaced or revoked while connecting. Paste the current key from Orchly into the plugin.' },
        { status: 401 },
      );
    }

    const { data: workspace } = await admin
      .from('workspaces')
      .select('id, name, slug, ai_traffic_method')
      .eq('id', plugin.workspaceId)
      .maybeSingle();
    const ws = workspace as { id: string; name: string | null; slug: string; ai_traffic_method: string | null } | null;

    // A site that tracks through the plugin should show up as the AI traffic source without a second
    // setup step. Never overrides a method someone already chose.
    if (ws && !ws.ai_traffic_method && body.tracking?.bots !== false) {
      await admin.from('workspaces').update({ ai_traffic_method: 'wordpress' }).eq('id', ws.id);
    }

    // Site Health reads which SEO plugin owns the head. Only for audit sites on this host.
    const seoColumn = body.seo_plugin?.id !== undefined ? SEO_PLUGIN_COLUMN[body.seo_plugin.id] : undefined;
    if (seoColumn !== undefined) {
      // The plugin's own report is better evidence than the crawl's guess: the content layer becomes
      // a confirmed WordPress with this SEO plugin (site-fix/layers.ts).
      const { data: sites } = await admin.from('site_health_sites').select('id, root_url, layers').eq('workspace_id', plugin.workspaceId);
      for (const site of ((sites ?? []) as { id: string; root_url: string; layers: Record<string, unknown> | null }[])) {
        if (bareHost(site.root_url) !== bareHost(body.site_url)) continue;
        const layers = site.layers ?? {};
        await admin.from('site_health_sites').update({
          layers: { ...layers, content: { ...(layers.content as Record<string, unknown> | undefined), platform: 'wordpress', seo_plugin: seoColumn, confirmed: true } },
        } as never).eq('id', site.id);
      }
    }

    const appOrigin = publicEnv().appUrl || request.nextUrl.origin;
    return NextResponse.json({
      workspace: { id: plugin.workspaceId, name: ws?.name ?? '' },
      reachable: reach.ok,
      reach_error: reach.error,
      app_url: ws?.slug ? `${appOrigin.replace(/\/+$/, '')}/${ws.slug}` : appOrigin,
      tracking: pluginTrackingRules(),
    });
  } catch (e) {
    void log.error('failed', e);
    return NextResponse.json({ error: 'Orchly could not save the connection. Try again in a minute.' }, { status: 500 });
  }
});
