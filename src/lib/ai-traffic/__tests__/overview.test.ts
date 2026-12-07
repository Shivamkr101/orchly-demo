import { describe, expect, it } from 'vitest';
import { buildOverview, overviewIsEmpty, type OverviewRow } from '../overview';

const row = (kind: OverviewRow['kind'], dim: string, v: Partial<OverviewRow> = {}): OverviewRow => ({
  kind, day: '1970-01-01', dim, bot: 0, human: 0, total: 0, p_bot: 0, p_human: 0, p_total: 0,
  bot_pages: 0, spoofed_visits: 0, bot_type: '', bot_name: '', ...v,
});
const W = { date_from: '2026-09-15', date_to: '2026-09-29' };

describe('buildOverview', () => {
  const rows: OverviewRow[] = [
    row('kpis', '', { bot: 90, human: 10, total: 100, p_bot: 45, p_human: 0, p_total: 45, spoofed_visits: 7 }),
    row('series', '', { day: '2026-09-16', bot: 5, human: 1, total: 6 }),
    row('series', '', { day: '2026-09-15', bot: 4, human: 0, total: 4 }),
    row('platform_series', 'chatgpt', { day: '2026-09-16', bot: 3, human: 1 }),
    row('platform_series', 'chatgpt', { day: '2026-09-15', bot: 2, human: 0 }),
    row('platform', 'claude', { bot: 10, total: 10, p_bot: 20, p_total: 20 }),
    row('platform', 'chatgpt', { bot: 50, human: 5, total: 55, p_bot: 25, p_total: 25, bot_type: 'AI Citation', bot_name: 'ChatGPT-User' }),
    row('country', 'US', { bot: 30, total: 30, p_bot: 10, p_total: 10 }),
    row('country', 'United States', { bot: 10, human: 2, total: 12, p_bot: 10, p_total: 10 }),
    row('country', '', { bot: 3, total: 3 }),
    row('country', 'DE', { bot: 1, total: 1 }),
    row('bot_type', 'Human Visit', { human: 10, total: 10 }),
    row('bot_type', 'AI Training', { bot: 60, total: 60 }),
    row('bot_type', 'AI Citation', { bot: 30, total: 30 }),
    row('status_code', '404', { bot: 10, total: 10, p_bot: 0, bot_pages: 4 }),
    row('status_code', '200', { bot: 30, total: 30, p_bot: 60, bot_pages: 12 }),
    row('status_code', '0', { bot: 5, total: 5 }),
  ];
  const o = buildOverview(rows, W);

  it('takes totals, the previous period and the spoofed count from the kpis row', () => {
    expect(o.totals).toEqual({ totalVisits: 100, botVisits: 90, humanVisits: 10, spoofedVisits: 7 });
    expect(o.prevTotals).toEqual({ botVisits: 45, humanVisits: 0, totalVisits: 45 });
    expect(o.dateRange).toEqual({ start: '2026-09-15', end: '2026-09-29' });
  });

  it('orders the series by date and groups the platform series by platform', () => {
    expect(o.trendData.map((p) => p.date)).toEqual(['2026-09-15', '2026-09-16']);
    expect(o.platformTrendData.chatgpt).toEqual([
      { date: '2026-09-15', botVisits: 2, humanVisits: 0 },
      { date: '2026-09-16', botVisits: 3, humanVisits: 1 },
    ]);
  });

  it('ranks platforms by total and fills the four chart cards, zero for a platform with no rows', () => {
    expect(o.topPlatforms.map((p) => p.platform)).toEqual(['chatgpt', 'claude']);
    expect(o.topPlatforms[0]).toMatchObject({ botVisitsChange: 100, humanVisitsChange: 100, botType: 'AI Citation' });
    expect(o.topPlatforms[1].botVisitsChange).toBe(-50);
    expect(o.platformCards.map((c) => c.platform)).toEqual(['all', 'chatgpt', 'perplexity', 'claude', 'gemini']);
    expect(o.platformCards[0]).toMatchObject({ botVisits: 90, humanVisits: 10, botVisitsChange: 100 });
    expect(o.platformCards[2]).toMatchObject({ botVisits: 0, humanVisits: 0, botVisitsChange: 0 });
  });

  it('merges country spellings and recomputes the change on the merged totals, dropping blanks', () => {
    expect(o.topCountries.map((c) => c.country)).toEqual(['United States', 'Germany']);
    expect(o.topCountries[0]).toMatchObject({ botVisits: 40, humanVisits: 2, totalVisits: 42, botVisitsChange: 100 });
  });

  it('shares bot types among bots only', () => {
    expect(o.botTypeDistribution).toEqual([
      { botType: 'AI Training', count: 60, percentage: (60 / 90) * 100 },
      { botType: 'AI Citation', count: 30, percentage: (30 / 90) * 100 },
    ]);
  });

  it('lists real status codes in code order with their URL counts', () => {
    expect(o.statusCodes.map((s) => [s.code, s.urls, s.change])).toEqual([[200, 12, -50], [404, 4, 100]]);
    expect(o.statusCodes[0].percentage).toBeCloseTo((30 / 45) * 100);
  });

  it('answers an empty workspace with zeros, and marks it empty for the short cache life', () => {
    const e = buildOverview([], W);
    expect(e.totals).toEqual({ totalVisits: 0, botVisits: 0, humanVisits: 0, spoofedVisits: 0 });
    expect(e.platformCards).toHaveLength(5);
    expect(overviewIsEmpty(e)).toBe(true);
    expect(overviewIsEmpty(o)).toBe(false);
  });
});
