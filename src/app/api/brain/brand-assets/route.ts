import { route, RouteError } from '@/lib/route';
import { getWebData } from '@/lib/web-data';
import { brandAssetsPatch, loadProfile } from '@/lib/brain/onboard';

/**
 * POST /api/brain/brand-assets { workspace_id }
 *
 * "Get from website" on the Brand Brain's visual page: read the brand's logo, icon and fonts from its
 * site and save them, replacing what is there (the person asked for a fresh read). Onboarding fills
 * the same fields when they are empty (lib/brain/onboard.ts brandAssetsPatch); this is the same
 * read on demand, for a workspace onboarded before they existed or a brand that changed its look.
 */
export const POST = route({}, async ({ db, workspaceId }) => {
  const web = getWebData();
  const profile = await loadProfile(db, workspaceId);
  if (!profile?.brand_url) throw new RouteError(400, 'Add the brand website first.');
  const branding = await web.styleguide(profile.brand_url, { via: 'usage', workspaceId, feature: 'brand-brain' }).catch(() => null);
  // Cleared so every field is read again, not only the empty ones.
  const patch = await brandAssetsPatch({ ...profile, logo_url: null, icon_url: null, brand_fonts: null }, branding, workspaceId);
  if (!Object.keys(patch).length) throw new RouteError(422, 'Nothing could be read from the website.');
  const { error } = await db.from('brand_profiles')
    .update({ ...patch, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId);
  if (error) throw error;
  return { updated: Object.keys(patch), ...patch };
});
