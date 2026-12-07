import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { getBingConnection, getBingAccessToken, submitBingUrlsOAuth } from '@/lib/bing/client';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

// Instant indexing: submit URLs to Bing for (re)crawl via the URL Submission API (up to 10k a day).
// Google has no bulk equivalent, and Bing's index also feeds Copilot, ChatGPT Search and DuckDuckGo.
export const POST = route({
  body: z.object({ urls: z.unknown() }),
}, async ({ body, db, workspaceId }) => {
  const conn = await getBingConnection(db, workspaceId);
  if (!conn?.oauth_data?.access_token) throw new RouteError(400, 'Bing not connected');

  const { data: cfg } = await db.from('bing_site_configs').select('site_url').eq('workspace_id', workspaceId).limit(1).maybeSingle();
  const siteUrl = cfg?.site_url;
  if (!siteUrl) throw new RouteError(404, 'No Bing site configured');

  const list: string[] = Array.isArray(body.urls) ? body.urls.filter((u): u is string => typeof u === 'string' && u.startsWith('http')) : [];
  if (!list.length) throw new RouteError(400, 'urls (array of absolute URLs) is required');
  if (list.length > 10000) throw new RouteError(400, 'Max 10,000 URLs per submission');

  try {
    const token = await getBingAccessToken(db, conn);
    await submitBingUrlsOAuth(token, siteUrl, list);
  } catch (e) {
    log.warn('Bing URL submission failed', { workspace_id: workspaceId, error: errorMessage(e) });
    throw new RouteError(502, 'Bing submission failed. Try again, or reconnect Bing Webmaster Tools.');
  }
  return { submitted: list.length };
});
