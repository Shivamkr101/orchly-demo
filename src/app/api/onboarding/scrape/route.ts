import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { getWebData } from '@/lib/web-data';
import { getWorkspaceContext } from '@/lib/workspace-context';
import { withScheme } from '@/lib/url';

/**
 * POST /api/onboarding/scrape { url, workspaceId? }  -> { scrapedContent, markdown }
 *
 * The single scrape path for onboarding. Reads the user's homepage once through lib/web-data and returns
 * clean markdown for the topic and prompt generators. Brand Brain reads the site separately, server
 * side (lib/brain/onboard.ts). Any signed-in account may call it before it has a workspace.
 */
export const POST = route({
  access: 'user',
  body: z.object({ url: z.string({ required_error: 'url required' }).trim().min(1, 'url required'), workspaceId: z.string().optional().catch(undefined) }),
}, async ({ body, userId }) => {
  // The workspace only labels the usage row, but an unchecked one would still let a caller write
  // across a tenant boundary, so it counts only for a member.
  const metered = body.workspaceId && !('error' in (await getWorkspaceContext({ id: body.workspaceId }))) ? body.workspaceId : null;
  // Before onboarding finishes there may be no workspace, so the per-user window is the one that matters.
  const limited = await limitSpend('scrape', { userId, workspaceId: metered });
  if (limited) return limited;
  // No workspace means no credit pays for the scrape, so the account also has a small daily cap.
  if (!metered) {
    const capped = await limitSpend('onboarding_scrape', { userId });
    if (capped) return capped;
  }

  const url = withScheme(body.url);
  if (!URL.canParse(url)) throw new RouteError(400, 'Invalid URL');
  const result = await getWebData().scrape(
    url,
    { formats: ['markdown'], mainContentOnly: true },
    metered ? { via: 'usage', workspaceId: metered, feature: 'onboarding-scrape', meta: { url: url.slice(0, 300) } } : { via: 'caller' },
  );
  if (!result.markdown) throw new RouteError(502, 'No content scraped');
  return { scrapedContent: result.markdown, markdown: result.markdown };
});
