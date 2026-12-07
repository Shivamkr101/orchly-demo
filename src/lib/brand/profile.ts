/**
 * The brand profile, one per workspace; every write (Brand page, Visual Identity tab, the agent) goes
 * through here. Only the fields listed below pass, so a request body cannot write any column, `id`
 * included. `cover_image_refs` is absent on purpose: the cover-refs route uploads, validates and owns it.
 */
import { OpError } from '@/lib/ops/types';
import { sanitizeBusinessProfile } from '@/lib/brand/business-profile';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';
import type { Db } from '@/lib/supabase/db';
import type { TablesUpdate } from '@/types/database';

export const BRAND_PROFILE_FIELDS = [
  'brand_name',
  'brand_url',
  'primary_market',
  'primary_language',
  'about_the_brand',
  'writing_style',
  'brand_colors',
  'aliases',
  'alias_domains',
  'image_style_guide',
  // The brand's marks and type: what a canvas, an image or a chart uses to look like the brand.
  'logo_url',
  'icon_url',
  'brand_fonts',
  // What the business sells, to whom and where; the content plan is judged against it.
  'business_profile',
] as const;

type BrandProfileField = (typeof BRAND_PROFILE_FIELDS)[number];
export type BrandProfilePatch = Partial<Record<BrandProfileField, unknown>>;

export class BrandProfileError extends OpError {
  constructor(code: 'validation_error', message: string) {
    super(code, message);
    this.name = 'BrandProfileError';
  }
}

/** Keep only editable fields, with light type checks. Unknown keys are ignored, not errors. */
export function cleanBrandPatch(input: Record<string, unknown>): BrandProfilePatch {
  const out: BrandProfilePatch = {};
  for (const field of BRAND_PROFILE_FIELDS) {
    if (!(field in input)) continue;
    const v = input[field];
    if (field === 'aliases' || field === 'alias_domains') {
      if (v !== null && !Array.isArray(v)) throw new BrandProfileError('validation_error', `${field} must be a list.`);
      out[field] = v === null ? [] : (v as unknown[]).map((x) => String(x).trim()).filter(Boolean);
    } else if (field === 'business_profile') {
      const profile = sanitizeBusinessProfile(v);
      if (!profile) throw new BrandProfileError('validation_error', 'business_profile needs at least one offer.');
      out[field] = profile;
    } else if (field === 'brand_fonts') {
      if (v === null) { out[field] = null; continue; }
      const f = v as { heading?: unknown; body?: unknown };
      if (typeof v !== 'object' || (typeof f.heading !== 'string' && typeof f.body !== 'string')) {
        throw new BrandProfileError('validation_error', 'brand_fonts is { heading, body }, font family names.');
      }
      const heading = String(f.heading ?? f.body).trim();
      const body = String(f.body ?? f.heading).trim();
      out[field] = { heading, body };
    } else if (field === 'logo_url' || field === 'icon_url') {
      if (v !== null && (typeof v !== 'string' || (v.trim() && !/^https:\/\//i.test(v.trim())))) {
        throw new BrandProfileError('validation_error', `${field} must be an https URL.`);
      }
      out[field] = v === null || !String(v).trim() ? null : String(v).trim();
    } else if (field === 'brand_colors') {
      if (v !== null && typeof v !== 'object') throw new BrandProfileError('validation_error', 'brand_colors must be an object or list.');
      out[field] = v;
    } else {
      if (v !== null && typeof v !== 'string') throw new BrandProfileError('validation_error', `${field} must be text.`);
      out[field] = v === null ? null : (v as string);
    }
  }
  return out;
}

/** Create or update the workspace's brand profile with the given fields. Returns the row. */
export async function updateBrandProfile(
  db: Db,
  { workspaceId, patch }: { workspaceId: string; patch: Record<string, unknown> },
): Promise<Record<string, unknown>> {
  const clean = cleanBrandPatch(patch);
  if (!Object.keys(clean).length) throw new BrandProfileError('validation_error', 'Nothing to change.');
  const now = new Date().toISOString();
  const { data, error } = await db
    .from('brand_profiles')
    .upsert({
      workspace_id: workspaceId,
      // cleanBrandPatch checked each field against the column it writes.
      ...(clean as TablesUpdate<'brand_profiles'>),
      ...('business_profile' in clean ? { business_profile_updated_at: now } : {}),
      updated_at: now,
    }, { onConflict: 'workspace_id' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  // The own brand (workspace_brands, synced by trigger) is part of the cached workspace context.
  await invalidateWorkspaceContext(workspaceId);
  return data as Record<string, unknown>;
}
