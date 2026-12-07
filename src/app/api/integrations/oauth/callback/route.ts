import '@edition/server';
import { NextResponse } from 'next/server';
import { authorizeIntegration } from '@/lib/ai-traffic/integration-auth';
import { sealOAuthData } from '@/lib/crypto/connection-secrets';
import { log } from '@/lib/log';
import { oauthAppFor } from '@/lib/integrations/oauth/apps';
import { exchangeCode, TokenExchangeError } from '@/lib/integrations/oauth/flow';
import { OAUTH_STATE_TTL_MS, oauthStateSecret, verifyOAuthState } from '@/lib/integrations/oauth/state';
import { route } from '@/lib/route';

export const dynamic = 'force-dynamic';

const logger = log.child({ route: 'integrations/oauth/callback' });

/**
 * POST /api/integrations/oauth/callback  { code, state }
 *   -> { provider, workspaceId, workspaceSlug, onboarding }
 *
 * The /oauth-callback page posts what the provider sent back. The state must be ours, unexpired,
 * and issued to the user who is signed in now: otherwise a link carrying someone else's state could
 * attach the signed-in person's account to that someone's workspace. Membership and edit access are
 * checked again, since either can be lost while the user is at the provider.
 */
export const POST = route({ access: 'public' }, async ({ req: request }) => {
  const body = (await request.json().catch(() => ({}))) as { code?: unknown; state?: unknown };
  const code = typeof body.code === 'string' ? body.code : '';
  const secret = oauthStateSecret();
  if (!secret) return NextResponse.json({ error: 'Integrations are not set up on this Orchly install.' }, { status: 503 });

  const checked = verifyOAuthState(secret, typeof body.state === 'string' ? body.state : null);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const { state } = checked;
  // From here the state is ours, so failures can say where to send the user back to.
  const fail = (error: string, status: number) => NextResponse.json({ error, workspaceSlug: state.workspaceSlug }, { status });
  const app = oauthAppFor(state.provider);
  const client = app?.client();
  if (!app || !client) return fail('This integration is not set up on this Orchly install.', 503);
  if (!code) return fail('Missing authorization code.', 400);

  const auth = await authorizeIntegration({ id: state.workspaceId }, { write: true });
  if (auth instanceof NextResponse) return auth;
  if (auth.userId !== state.userId) {
    return fail('This connection was started by another account. Start it again.', 403);
  }

  const result = {
    provider: state.provider,
    workspaceId: state.workspaceId,
    workspaceSlug: state.workspaceSlug,
    onboarding: state.onboarding === true,
  };

  let token;
  try {
    token = await exchangeCode(app, client, code);
  } catch (err) {
    // A code redeemed twice (a reload of the callback page) is fine when the first redemption saved
    // the connection, which it did within this state's lifetime. An older connection proves nothing.
    if (err instanceof TokenExchangeError && err.invalidGrant) {
      const { data: existing } = await auth.admin
        .from('connections')
        .select('id')
        .eq('provider', state.provider)
        .eq('workspace_id', state.workspaceId)
        .eq('connected_by', state.userId)
        .eq('status', 'active')
        .gte('updated_at', new Date(Date.now() - OAUTH_STATE_TTL_MS).toISOString())
        .limit(1)
        .maybeSingle();
      if (existing) return NextResponse.json(result);
    }
    await logger.error('OAuth token exchange failed', err, { provider: state.provider, workspace_id: state.workspaceId });
    return fail('Could not finish connecting. Try again.', 502);
  }

  const { error } = await auth.admin.from('connections').upsert(
    {
      provider: state.provider,
      workspace_id: state.workspaceId,
      name: `${state.provider} Connection`,
      // No config: a reconnect keeps what was set up (GA4's property and events); a new row starts at '{}'.
      is_active: true,
      // Tokens are sealed before they are stored (SEC-12); the provider's extra ids stay queryable.
      oauth_data: sealOAuthData({
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_in: token.expires_in,
        token_type: token.token_type,
        issued_at: Date.now(),
        ...app.extraOAuthData?.(token),
      }),
      // "Connected by" in Settings; a reconnect resets the health status.
      connected_by: state.userId,
      status: 'active',
      status_detail: null,
    },
    // owner_key is the zero uuid for a workspace connection (migration 20261123105412).
    { onConflict: 'provider,workspace_id,owner_key' },
  );
  if (error) {
    await logger.error('saving the OAuth connection failed', error, { provider: state.provider, workspace_id: state.workspaceId });
    return fail('Connected, but the connection could not be saved. Try again.', 500);
  }
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
