import { z } from 'zod';
import { route } from '@/lib/route';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';
import type { TablesUpdate } from '@/types/database';

/** GET /api/workspaces/[workspaceId]: the workspace with its brand profile's fields. */
export const GET = route({}, async ({ db, workspaceId }) => {
  const [{ data: workspace, error }, { data: brand }] = await Promise.all([
    db.from('workspaces').select('*').eq('id', workspaceId).single(),
    db.from('brand_profiles').select('brand_name, brand_url, primary_market, primary_language, aliases, alias_domains').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  if (error) throw error;
  return {
    workspace: {
      ...workspace,
      primary_brand_name: brand?.brand_name ?? null,
      primary_brand_domain: brand?.brand_url ?? null,
      company_url: brand?.brand_url ?? null,
      primary_market: brand?.primary_market ?? null,
      primary_language: brand?.primary_language ?? null,
      aliases: brand?.aliases ?? [],
      alias_domains: brand?.alias_domains ?? [],
    },
  };
});

/**
 * PATCH /api/workspaces/[workspaceId] { primary_brand_name?, primary_brand_domain?, aliases?, alias_domains? }
 * Admins only. The brand fields live on brand_profiles.
 */
export const PATCH = route({
  access: 'admin',
  body: z.object({
    primary_brand_name: z.string().nullish(),
    primary_brand_domain: z.string().nullish(),
    aliases: z.array(z.string()).nullish(),
    alias_domains: z.array(z.string()).nullish(),
  }),
}, async ({ body, db, workspaceId }) => {
  const brand: TablesUpdate<'brand_profiles'> = {};
  if (body.primary_brand_name !== undefined) brand.brand_name = body.primary_brand_name;
  if (body.primary_brand_domain !== undefined) brand.brand_url = body.primary_brand_domain;
  if (body.aliases !== undefined) brand.aliases = body.aliases;
  if (body.alias_domains !== undefined) brand.alias_domains = body.alias_domains;
  if (!Object.keys(brand).length) return { message: 'No fields to update' };

  const { error } = await db.from('brand_profiles').upsert({ workspace_id: workspaceId, ...brand }, { onConflict: 'workspace_id' });
  if (error) throw error;
  // The own brand (synced from brand_profiles by trigger) is part of the cached context.
  await invalidateWorkspaceContext(workspaceId);

  const [{ data: workspace, error: readError }, { data: saved }] = await Promise.all([
    db.from('workspaces').select('*').eq('id', workspaceId).single(),
    db.from('brand_profiles').select('brand_name, brand_url').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  if (readError) throw readError;
  return { workspace: { ...workspace, primary_brand_name: saved?.brand_name, primary_brand_domain: saved?.brand_url } };
});
