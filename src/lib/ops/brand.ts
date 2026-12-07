/**
 * The brand profile agents write as (name, site, market, language, overview, voice). Everything else
 * the agents know lives in Brand Brain (ops/brain.ts). Same functions as the Brand Brain page (lib/brand).
 */
import { z } from 'zod';
import { defineOp } from './define';
import { OpError } from './types';
import { updateBrandProfile, BRAND_PROFILE_FIELDS } from '@/lib/brand/profile';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: unknown, n = 160) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };

const PROFILE_LABELS: Record<string, string> = {
  brand_name: 'Brand name', brand_url: 'Website', primary_market: 'Market', primary_language: 'Language',
  about_the_brand: 'Overview', writing_style: 'Voice and tone',
  brand_colors: 'Colours', aliases: 'Other names', alias_domains: 'Other domains', image_style_guide: 'Image style',
  logo_url: 'Logo', icon_url: 'Icon', brand_fonts: 'Fonts',
};

export const updateBrandProfileOp = defineOp({
  name: 'update_brand_profile',
  title: 'Update the brand profile',
  risk: 'write',
  access: 'brand_brain',
  description:
    'Change the brand profile every agent writes from: brand_name, brand_url, primary_market, primary_language, about_the_brand, ' +
    'writing_style (voice and tone), aliases and alias_domains (other names and domains the brand goes by, ' +
    'which AI-visibility detection uses), image_style_guide, logo_url and icon_url (https URLs of the full logo and the square mark), brand_fonts ({ heading, body } font family names). Send only the fields that change. brand_url is the business own website; to add a page or document for agents to read, use add_brain_file instead. Read the current values with get_brand_brain first. Facts, rules and priorities are Brand Brain items (add_to_brand_brain), not profile fields.',
  input: z.object({
    brand_name: z.string().optional(),
    brand_url: z.string().optional(),
    primary_market: z.string().optional(),
    primary_language: z.string().optional(),
    about_the_brand: z.string().optional(),
    writing_style: z.string().optional(),
    aliases: z.array(z.string()).optional(),
    alias_domains: z.array(z.string()).optional(),
    image_style_guide: z.string().optional(),
    logo_url: z.string().url().optional(),
    icon_url: z.string().url().optional(),
    brand_fonts: z.object({ heading: z.string(), body: z.string() }).optional(),
  }),
  preview: async (input, ctx) => {
    const { data } = await ctx.db.from('brand_profiles').select(BRAND_PROFILE_FIELDS.join(', ')).eq('workspace_id', ctx.workspaceId).maybeSingle();
    const current = (data ?? {}) as Record<string, unknown>;
    const items = Object.entries(input)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => ({
        label: PROFILE_LABELS[k] ?? k,
        detail: `${clip(Array.isArray(current[k]) ? (current[k] as string[]).join(', ') : current[k] ?? '(empty)', 70)} -> ${clip(Array.isArray(v) ? v.join(', ') : v, 110)}`,
      }));
    return { summary: `Update ${plural(items.length, 'brand field')}`, items };
  },
  execute: async (input, ctx) => {
    const row = await updateBrandProfile(ctx.db, { workspaceId: ctx.workspaceId, patch: input as Record<string, unknown> });
    return { updated: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined), brand_name: row.brand_name ?? null };
  },
  page: '/brand-brain/company',
});

export const BRAND_OPS = [updateBrandProfileOp];
