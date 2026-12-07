import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { buildShoppingAnalytics } from '@/lib/shopping/analytics';
import { shoppingFor } from '@/lib/shopping/op-context';
import { periodView } from '@/lib/api/params';
import type { Row } from '@/lib/insight';
import { defineSource } from './source';

/**
 * AI shopping: how the brand's products show up in shopping answers, the same numbers as the
 * Shopping page (buildShoppingAnalytics). The products themselves are records (list_records kind
 * products). Needs a plan with shopping.
 */
export const shopping = defineSource({
  name: 'shopping',
  title: 'AI shopping',
  access: 'shopping',
  description: 'The brand\'s products in AI shopping answers: visibility, win rate, positions, merchant share, leaderboard and trend.',
  views: { overview: 'brand visibility in shopping answers, the leaderboard, merchants, positions and the trend' },
  input: {
    platform: z.string().optional(),
    topic_id: z.string().optional(),
    tag_id: z.string().optional(),
    brand_name: z.string().optional().describe('A tracked brand; default your own'),
    brand_domain: z.string().optional(),
    granularity: z.enum(['day', 'week', 'month']).optional(),
  },
  run: async (_view, input, ctx) => {
    const { period, shop } = await shoppingFor(getSupabaseAdmin(), ctx.workspaceId, input);
    return { period: periodView(period), brand_id: shop.brandId, ...(await buildShoppingAnalytics(shop)) } as Row;
  },
});
