/** The AI-visibility brand picker: the own brand and the tracked competitors from workspace_brands. */

import { route } from '@/lib/route';

export interface BrandOption {
  brand_id: string;
  name: string;
  domain: string | null;
  kind: 'own' | 'competitor';
  is_primary: boolean;
}

export const GET = route({}, async ({ db, workspaceId }) => {
  const { data, error } = await db
    .from('workspace_brands')
    .select('id, canonical_name, primary_domain, kind')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true)
    .in('kind', ['own', 'competitor']);
  if (error) throw error;

  const brands: BrandOption[] = (data ?? [])
    .map((b): BrandOption => ({
      brand_id: b.id,
      name: b.canonical_name ?? '',
      domain: b.primary_domain ?? null,
      kind: b.kind as BrandOption['kind'],
      is_primary: b.kind === 'own',
    }))
    // The own brand first, then competitors alphabetically.
    .sort((a, b) =>
      a.is_primary === b.is_primary ? a.name.localeCompare(b.name) : a.is_primary ? -1 : 1,
    );

  return { brands };
});
