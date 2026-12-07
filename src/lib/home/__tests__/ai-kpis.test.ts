import { describe, expect, it } from 'vitest';
import { aiKpisFromOverview } from '../summary';

const empty = { visibility: 0, sentiment: 0, position: 0, visibilityChange: 0, sentimentChange: 0, positionChange: 0 };

describe('Home AI card from one visibility_overview call', () => {
  it('computes both windows\' visibility the way brand_visibility does', () => {
    const k = aiKpisFromOverview([
      { section: 'exec_total', completed: 200 },
      { section: 'exec_platform', completed_prev: 60 },
      { section: 'exec_platform', completed_prev: 40 },
      { section: 'kpi', ewb: 50 },
      { section: 'brand', ewb_prev: 20, avg_rank: 2.5, avg_sentiment: 71.2 },
    ], empty);
    expect(k).toMatchObject({ visibility: 25, sentiment: 71.2, position: 2.5, visibilityChange: 25, hasPrompts: true, hasAnswers: true });
  });

  it('is empty-safe', () => {
    expect(aiKpisFromOverview([], empty)).toMatchObject({ visibility: 0, visibilityChange: 0, hasPrompts: false, hasAnswers: false });
  });
});
