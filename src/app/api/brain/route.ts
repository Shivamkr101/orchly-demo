/**
 * GET: everything the Brand Brain page shows in one request (items including the person's personal
 * ones, groups, profile, files, counts), so moving between sections costs nothing.
 * POST { workspace_id, items: [{ section?, content, kind?, group?, personal? }] }: items a person typed.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { route } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { addItems, listBrain, type DraftItem } from '@/lib/brain/items';
import { listFiles } from '@/lib/brain/files';
import { utcDay } from '@/lib/dates/utc';

export const GET = route({}, async ({ db, workspaceId, userId }) => {
  const [brain, files, profile, competitors] = await Promise.all([
    listBrain(db, { workspaceId, userId }),
    listFiles(db, { workspaceId }),
    db.from('brand_profiles')
      .select('brand_name, brand_url, primary_market, primary_language, about_the_brand, writing_style, brand_colors, aliases, alias_domains, image_style_guide, logo_url, icon_url, brand_fonts, cover_image_refs, business_profile')
      .eq('workspace_id', workspaceId).maybeSingle(),
    db.from('ai_competitors').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('is_active', true),
  ]);
  return NextResponse.json(
    { ...brain, files, profile: profile.data ?? null, competitors: competitors.count ?? 0 },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});

/** One typed item as the page sends it; addItems validates the content and section. */
type TypedItem = Pick<DraftItem, 'section' | 'kind' | 'group' | 'review_at' | 'steers'> & { content?: unknown; personal?: boolean };

export const POST = route({
  body: z.object({ items: z.array(z.custom<TypedItem>((v) => !!v && typeof v === 'object')).default([]) }),
}, async ({ body, db, workspaceId, userId }) => {
  const limited = await limitSpend('embed', { userId, workspaceId });
  if (limited) return limited;
  const items = body.items.slice(0, 50).map((i) => ({
    content: String(i.content ?? ''),
    section: i.personal ? null : i.section,
    scope: i.personal ? 'personal' as const : 'workspace' as const,
    kind: i.kind,
    group: i.group ?? null,
    review_at: i.section === 'strategy' ? (i.review_at ?? utcDay(Date.now() + 90 * 86_400_000)) : null,
    steers: i.section === 'strategy' ? (i.steers ?? ['recommendations', 'content']) : null,
  }));
  return addItems(db, { workspaceId, userId, items, source: 'you', status: 'active' });
});
