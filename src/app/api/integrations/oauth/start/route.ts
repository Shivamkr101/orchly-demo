import '@edition/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth';
import { log } from '@/lib/log';
import { oauthAppFor } from '@/lib/integrations/oauth/apps';
import { authorizationUrl } from '@/lib/integrations/oauth/flow';
import { oauthStateSecret, signOAuthState } from '@/lib/integrations/oauth/state';

export const dynamic = 'force-dynamic';

const logger = log.child({ route: 'integrations/oauth/start' });

/**
 * POST /api/integrations/oauth/start
 *   { provider, workspaceId, onboarding?, onboardingStep? }  -> { authUrl }
 *
 * Starts connecting an OAuth integration to a workspace the caller can edit. The signed state names
 * the provider, workspace and user; the callback route accepts it only from that same user.
 */
export const POST = route({
  body: z.object({
    provider: z.string().catch(''),
    onboarding: z.boolean().catch(false).default(false),
    onboardingStep: z.string().optional().catch(undefined),
  }),
}, async ({ body, db, ws, workspaceId, userId }) => {
  const app = oauthAppFor(body.provider);
  if (!app) throw new RouteError(400, 'Unknown integration.');
  await requireIntegrationEditor(db, workspaceId, userId);

  const client = app.client();
  const secret = oauthStateSecret();
  if (!client || !secret) {
    logger.warn('OAuth integration not configured', { provider: body.provider, client: Boolean(client), state_secret: Boolean(secret) });
    throw new RouteError(503, 'This integration is not set up on this Orchly install.');
  }

  const state = signOAuthState(secret, {
    provider: body.provider,
    workspaceId,
    workspaceSlug: ws.slug || null,
    userId,
    onboarding: body.onboarding,
    onboardingStep: body.onboardingStep,
  });
  return NextResponse.json({ authUrl: authorizationUrl(app, client, state) }, { headers: { 'Cache-Control': 'no-store' } });
});
