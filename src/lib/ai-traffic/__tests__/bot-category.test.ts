import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AI_BOT_PATTERNS, botCategorySql } from '../patterns';

/**
 * Every Tinybird pipe that groups AI traffic by category pastes botCategorySql() verbatim, because
 * pipes cannot import. This fails when a bot is added to or moved in AI_BOT_PATTERNS and a pipe was
 * not updated, which would otherwise split one bot across two categories depending on the screen.
 */

const PIPES = [
  'tinybird/endpoints/ai_traffic_pages.pipe',
  'tinybird/endpoints/ai_traffic_dimension.pipe',
  'tinybird/endpoints/ai_traffic_overview.pipe',
  'tinybird/endpoints/ai_traffic_pages_table.pipe',
  'tinybird/endpoints/ai_traffic_audit_logs.pipe',
  'tinybird/endpoints/page_bots.pipe',
  'tinybird/materializations/mv_ai_traffic_page_daily.pipe',
];

const squash = (s: string) => s.replace(/\s+/g, ' ');

describe('bot category SQL', () => {
  it.each(PIPES)('%s uses the current category expression', (file) => {
    const sql = readFileSync(path.join(process.cwd(), file), 'utf8');
    expect(squash(sql)).toContain(squash(botCategorySql()));
  });

  it('gives each bot name one category', () => {
    const seen = new Map<string, string>();
    for (const p of AI_BOT_PATTERNS) {
      expect(seen.get(p.botName) ?? p.botType).toBe(p.botType);
      seen.set(p.botName, p.botType);
    }
  });

  it('uses plain tokens, since the WordPress plugin matches each one as a substring', () => {
    for (const p of AI_BOT_PATTERNS) expect(p.pattern.source, p.botName).toMatch(/^[A-Za-z0-9 !._-]+$/);
  });

  it('never puts a token below a shorter token it contains, which would make it unreachable', () => {
    const tokens = AI_BOT_PATTERNS.map((p) => p.pattern.source.toLowerCase());
    tokens.forEach((later, j) => tokens.slice(0, j).forEach((earlier) => {
      expect(later.includes(earlier) && later !== earlier, `${later} is shadowed by ${earlier}`).toBe(false);
    }));
  });
});
