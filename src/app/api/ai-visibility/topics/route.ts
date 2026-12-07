import { NextResponse } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { createTopic, TrackingError } from '@/lib/tracking';

/** GET /api/ai-visibility/topics?workspace_id=: the workspace's topics with their prompt counts. */
export const GET = route({}, async ({ db, workspaceId }) => {
  const [topicsResult, brandProfileResult] = await Promise.all([
    db.from('ai_topics').select('*, prompt_count:ai_prompts(count)').eq('workspace_id', workspaceId).order('created_at', { ascending: false }),
    db.from('brand_profiles').select('brand_name, brand_url').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  const { data: topics, error: topicsError } = topicsResult;
  if (topicsError) throw topicsError;

  const brandProfile = brandProfileResult.data;
  const primaryBrandDomain = brandProfile?.brand_url || null;
  let primaryBrand = brandProfile?.brand_name || 'Your Brand';

  // Without a brand name, the domain's first label stands in for it.
  if (!brandProfile?.brand_name && primaryBrandDomain) {
    const domainParts = primaryBrandDomain.split('.');
    if (domainParts.length > 0) {
      primaryBrand = domainParts[0].split('-')[0].charAt(0).toUpperCase() + domainParts[0].slice(1);
    }
  }

  const formattedTopics = (topics ?? []).map((topic) => ({
    ...topic,
    prompt_count: topic.prompt_count?.[0]?.count || 0,
    primary_brand: primaryBrand,
    primary_brand_name: brandProfile?.brand_name || primaryBrand,
    primary_brand_domain: primaryBrandDomain,
  }));

  return NextResponse.json({ topics: formattedTopics }, { headers: { 'Cache-Control': 'private, no-store' } });
});

/** POST /api/ai-visibility/topics: create a topic. */
export const POST = route({
  status: 201,
  body: z.object({ name: z.string().optional(), description: z.string().nullish(), enabled: z.boolean().optional() }),
}, async ({ body, db, workspaceId }) => {
  if (!body.name) throw new RouteError(400, 'workspace_id and name are required');
  try {
    const topic = await createTopic(db, { workspaceId, name: body.name, description: body.description, enabled: body.enabled ?? true });
    return { topic };
  } catch (e) {
    if (e instanceof TrackingError) throw new RouteError(400, e.message);
    throw e;
  }
});
