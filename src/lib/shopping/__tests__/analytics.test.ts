import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tinybird/query', () => ({ queryPipe: vi.fn(), queryPipeOne: vi.fn() }));
vi.mock('@/lib/cache/redis-cache', () => ({ withViewCache: vi.fn(), hashParams: () => 'h' }));
vi.mock('@/lib/workspace-context', () => ({ getWorkspaceContext: vi.fn() }));
vi.mock('@/lib/entitlements/server', () => ({ workspaceCanAccess: vi.fn() }));

import {
  shapeBrandOverview, shapeSeries, shapeMerchantShare, shapeBrandShareByMerchant, wilsonVisibility,
  type BrandOverviewRow,
} from '../analytics';
import { UNBRANDED_ID, type BrandInfo, type MerchantInfo } from '../api-context';

const OWN = '11111111-1111-1111-1111-111111111111';
const RIVAL = '22222222-2222-2222-2222-222222222222';
const brandsById = new Map<string, BrandInfo>([
  [OWN, { brand_id: OWN, name: 'Acme', domain: 'acme.com', isPrimary: true, kind: 'own' }],
  [RIVAL, { brand_id: RIVAL, name: 'Rival', domain: 'rival.com', isPrimary: false, kind: 'competitor' }],
]);

const row = (o: BrandOverviewRow): BrandOverviewRow => ({
  total_shopping_executions: 50, prev_total_shopping_executions: 40,
  is_unbranded: 0, is_own_brand: 0, first_card: 0, second_card: 0, third_card: 0, fourplus_card: 0,
  prev_appearances: 0, prev_executions_with_brand: 0, prev_avg_position: 0, prev_share_of_voice: 0,
  reciprocal_position_sum: 0, avg_rating: 0, ...o,
});

describe('wilsonVisibility', () => {
  it('matches the pipe formula', () => {
    const v = wilsonVisibility(10, 50, 6);
    expect(v.visibility).toBe(0.2);
    expect(v.visibility_weighted).toBe(0.12);
    expect(v.visibility_low).toBeCloseTo(0.1124, 4);
    expect(v.visibility_high).toBeCloseTo(0.3304, 4);
  });
  it('is zero without shopping executions', () => {
    expect(wilsonVisibility(0, 0, 0)).toMatchObject({ visibility: 0, total: 0, visibility_low: 0 });
  });
});

describe('shapeBrandOverview', () => {
  const rows = [
    row({ brand_id: OWN, brand_name: 'acme', appearances: 30, executions_with_brand: 10, avg_position: 2, share_of_voice: 60,
      reciprocal_position_sum: 6, first_card: 5, second_card: 3, is_own_brand: 1,
      prev_appearances: 10, prev_executions_with_brand: 8, prev_avg_position: 4, prev_share_of_voice: 50 }),
    row({ brand_id: RIVAL, brand_name: 'rival', appearances: 15, executions_with_brand: 5, avg_position: 3, share_of_voice: 30 }),
    row({ brand_id: UNBRANDED_ID, brand_name: '', appearances: 5, executions_with_brand: 5, avg_position: 5, share_of_voice: 10, is_unbranded: 1 }),
  ];
  const out = shapeBrandOverview(rows, { brandId: OWN, brandsById });

  it('reads the selected brand for the headline', () => {
    expect(out.visibility).toMatchObject({ mentioned: 10, total: 50, visibility: 0.2, visibility_weighted: 0.12 });
  });

  it('computes changes against the previous window inline', () => {
    const own = out.leaderboard[0];
    expect(own).toMatchObject({ name: 'Acme', isOwn: true, visibility: 20, share_of_voice: 60 });
    // previous visibility 8/40 = 20% -> 0 change; SoV 50 -> 60 = +20%; position 4 -> 2 = +50% (lower is better)
    expect(own.visibilityChange).toBe(0);
    expect(own.sovChange).toBe(20);
    expect(own.positionChange).toBe(50);
  });

  it('has no change for a brand absent from the previous window', () => {
    const rival = out.leaderboard[1];
    expect(rival).toMatchObject({ visibilityChange: null, sovChange: null, positionChange: null });
  });

  it('labels the unbranded bucket and leaves it out of position frequency', () => {
    expect(out.leaderboard[2]).toMatchObject({ name: 'Unbranded / Other', isUnbranded: true });
    expect(out.positionFrequency.map((p) => p.brand_id)).toEqual([OWN, RIVAL]);
    expect(out.positionFrequency[0]).toMatchObject({ first_card: 5, second_card: 3, brand_domain: 'acme.com' });
  });

  it('is empty without rows', () => {
    const empty = shapeBrandOverview([], { brandId: OWN, brandsById });
    expect(empty.leaderboard).toEqual([]);
    expect(empty.visibility.total).toBe(0);
  });
});

describe('shapeSeries', () => {
  const rows = [
    { bucket: '2026-09-01', total_executions: 20, shopping_executions: 10, shopping_product_total: 40, mode_rate: 50, total_appearances: 40, appearances: 4, executions_with_brand: 3, avg_position: 2.5 },
    { bucket: '2026-09-02', total_executions: 10, shopping_executions: 0, shopping_product_total: 0, mode_rate: 0, total_appearances: 0, appearances: 0, executions_with_brand: 0, avg_position: 0 },
    { bucket: '2026-09-03', total_executions: 0, shopping_executions: 2, shopping_product_total: 2, mode_rate: null, total_appearances: 2, appearances: 1, executions_with_brand: 1, avg_position: 1 },
  ];
  const s = shapeSeries(rows);
  it('keeps mode-rate buckets that had executions', () => {
    expect(s.modeRateSeries.map((m) => m.bucket)).toEqual(['2026-09-01', '2026-09-02']);
  });
  it('plots trends where the brand appeared, as the brand timeseries did', () => {
    expect(s.trends).toEqual([
      { date: '2026-09-01', visibility: 30, sov: 10, position: 2.5 },
      { date: '2026-09-03', visibility: 50, sov: 50, position: 1 },
    ]);
    expect(s.brandSeries).toHaveLength(2);
  });
});

describe('merchants', () => {
  const merchantsById = new Map<string, MerchantInfo>([['m1', { merchant_id: 'm1', name: 'Shop One', domain: 'one.com', isOwn: true }]]);
  it('computes the share change from the inline previous share', () => {
    const out = shapeMerchantShare([
      { merchant_id: 'm1', merchant_name: 'x', option_rows: 3, merchant_share: 60, prev_merchant_share: 40 },
      { merchant_id: 'm2', merchant_name: 'Two', option_rows: 2, merchant_share: 40, prev_merchant_share: null },
    ], { merchantsById });
    expect(out[0]).toMatchObject({ name: 'Shop One', isOwn: true, change: 50 });
    expect(out[1]).toMatchObject({ name: 'Two', change: null });
  });
  it('groups brand share by merchant and says when more merchants exist', () => {
    const rows = ['m1', 'm2', 'm3'].flatMap((m) => [
      { merchant_id: m, merchant_name: m, brand_id: OWN, option_rows: 2, merchant_total: 3, brand_share_in_merchant: 66.67, rn: 1 },
      { merchant_id: m, merchant_name: m, brand_id: RIVAL, option_rows: 1, merchant_total: 3, brand_share_in_merchant: 33.33, rn: 2 },
    ]);
    const out = shapeBrandShareByMerchant(rows, { merchantsById, brandsById }, 2);
    expect(out.brandShareByMerchant.map((m) => m.merchant_id)).toEqual(['m1', 'm2']);
    expect(out.hasMoreMerchants).toBe(true);
    expect(out.brandShareByMerchant[0].brands[0]).toMatchObject({ name: 'Acme', isOwn: true });
    expect(shapeBrandShareByMerchant(rows, { merchantsById, brandsById }, 3).hasMoreMerchants).toBe(false);
  });
});
