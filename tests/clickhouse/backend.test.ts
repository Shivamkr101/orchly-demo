import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { clickhouseConfig, clickhouseExec, clickhouseJson, chIdent } from '@/lib/analytics/clickhouse-http';
import { migrateClickHouse } from '@/lib/analytics/clickhouse-migrate';
import { CLICKHOUSE_SCHEMA } from '@/lib/analytics/clickhouse-schema.generated';
import { runCopy } from '@/lib/analytics/copies';
import { ENDPOINT_NAMES, SCHEDULED_COPIES, type PipeName } from '@/lib/analytics/pipe-registry.generated';
import { PIPES } from '@/lib/analytics/pipes.generated';
import { analytics, queryEndpoint } from '@/lib/analytics/query';
import { deleteRows } from '@/lib/analytics/write';
import type { AnalyticsDatasource } from '@/lib/analytics/adapter';
import { ACME, BING_SITE, GLOBEX, SITE_URL, WS, paramSets } from './params';

/*
 * The ClickHouse backend end to end, against a real server: the generated schema from an empty
 * database, the fixtures through the adapter's ingest (so the materialized views fill the rollups),
 * every copy pipe once, every endpoint with a few parameter sets, and saved-results SQL.
 *
 *   CLICKHOUSE_URL=http://localhost:8123 CLICKHOUSE_DATABASE=orchly_test npx vitest run --config vitest.clickhouse.config.mts
 *
 * The database is DROPPED and created again, so its name must end in _test or _ci.
 */
const fixtures = JSON.parse(readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8')) as Record<string, Array<Record<string, unknown>>>;
const RANGE = { date_from: '2026-10-01', date_to: '2026-10-02' };

const select = async <T>(sql: string) => (await clickhouseJson<T>({ sql, label: 'test read', settings: { output_format_json_quote_64bit_integers: 0 } })).data;

describe.skipIf(!process.env.CLICKHOUSE_URL)('ClickHouse backend', () => {
  let firstMigration: Awaited<ReturnType<typeof migrateClickHouse>>;

  beforeAll(async () => {
    const config = clickhouseConfig();
    if (!config.database || !/_(test|ci)$/.test(config.database)) {
      throw new Error('Set CLICKHOUSE_DATABASE to a throwaway database whose name ends in _test or _ci: this suite drops it.');
    }
    await clickhouseExec({ sql: `DROP DATABASE IF EXISTS ${chIdent(config.database)} SYNC`, label: 'reset', config: { ...config, database: undefined } });
    firstMigration = await migrateClickHouse({ createDatabase: true });
  }, 300_000);

  describe('schema', () => {
    it('builds every table and view from an empty database', () => {
      expect(firstMigration.manual).toEqual([]);
      expect(firstMigration.warnings).toEqual([]);
      expect(firstMigration.created).toEqual(CLICKHOUSE_SCHEMA.map((o) => o.name));
    });

    it('has nothing to do the second time', async () => {
      const again = await migrateClickHouse();
      expect(again).toMatchObject({ created: [], altered: [], recreated: [], manual: [] });
      expect(again.unchanged).toHaveLength(CLICKHOUSE_SCHEMA.length);
    });
  });

  describe('fixtures', () => {
    it('cover every datasource an endpoint reads, directly or through a view or a copy', () => {
      const derived = new Set([
        ...CLICKHOUSE_SCHEMA.flatMap((o) => (o.kind === 'view' ? [o.target] : [])),
        ...SCHEDULED_COPIES.map((c) => c.target),
      ]);
      const tables = new Set(CLICKHOUSE_SCHEMA.filter((o) => o.kind === 'table').map((o) => o.name));
      const reads = new Set<string>();
      const visit = (name: string, seen = new Set<string>()) => {
        if (seen.has(name)) return;
        seen.add(name);
        for (const r of PIPES[name]?.reads ?? []) {
          if (tables.has(r)) reads.add(r);
          else if (PIPES[r]) visit(r, seen);
        }
      };
      for (const e of ENDPOINT_NAMES) visit(e);
      expect([...reads].filter((t) => !fixtures[t] && !derived.has(t)).sort()).toEqual([]);
    });

    it('ingest through the adapter', async () => {
      for (const [datasource, rows] of Object.entries(fixtures)) {
        const res = await analytics().ingest(datasource as AnalyticsDatasource, rows, { wait: true });
        expect(res, datasource).toEqual({ successful_rows: rows.length, quarantined_rows: 0 });
      }
      const [{ n }] = await select<{ n: number }>('SELECT count() AS n FROM events_mentions');
      expect(n).toBe(fixtures.events_mentions.length);
    }, 120_000);

    it('fill the rollups through the materialized views', async () => {
      const counts = await select<{ t: string; n: number }>(
        "SELECT 'rollup_mentions_daily' AS t, count() AS n FROM rollup_mentions_daily UNION ALL SELECT 'ai_traffic_daily', count() FROM ai_traffic_daily UNION ALL SELECT 'gsc_facts_by_page', count() FROM gsc_facts_by_page",
      );
      const byTable = Object.fromEntries(counts.map((c) => [c.t, Number(c.n)]));
      expect(byTable.rollup_mentions_daily).toBeGreaterThan(0);
      expect(byTable.ai_traffic_daily).toBeGreaterThan(0);
      expect(byTable.gsc_facts_by_page).toBe(fixtures.gsc_facts.length);
    });
  });

  describe('copy pipes', () => {
    it('page_daily_copy builds page_daily from the committed GSC and GA4 days', async () => {
      expect(await runCopy('page_daily_copy')).toMatchObject({ target: 'page_daily', mode: 'append' });
      const rows = await select<Record<string, unknown>>(
        'SELECT toString(date) AS date, host, path, gsc_clicks, gsc_impressions, gsc_pos_sum, ga_sessions FROM page_daily FINAL ORDER BY date, host, path',
      );
      expect(rows).toEqual([
        { date: '2026-10-01', host: '', path: '/pricing', gsc_clicks: 0, gsc_impressions: 0, gsc_pos_sum: 0, ga_sessions: 5 },
        { date: '2026-10-01', host: 'acme.example', path: '/pricing', gsc_clicks: 7, gsc_impressions: 70, gsc_pos_sum: 150, ga_sessions: 0 },
        { date: '2026-10-02', host: 'acme.example', path: '/blog/launch', gsc_clicks: 2, gsc_impressions: 20, gsc_pos_sum: 60, ga_sessions: 0 },
      ]);
    });

    it('runs every copy pipe', async () => {
      const params: Record<string, Record<string, string>> = {
        // Before any fixture was written, so it commits nothing and changes no read below.
        slice_commits_backfill: { before: '2026-09-01 00:00:00' },
        gsc_facts_by_page_backfill: { from_date: '2026-01-01', to_date: '2026-01-31' },
      };
      for (const def of Object.values(PIPES).filter((p) => p.kind === 'copy')) {
        await expect(runCopy(def.name, params[def.name] ?? {}), def.name).resolves.toMatchObject({ target: def.datasource });
      }
    });
  });

  describe('endpoints', () => {
    it('every endpoint runs through the adapter with each parameter set', async () => {
      const failures: string[] = [];
      for (const name of ENDPOINT_NAMES) {
        for (const { label, params } of paramSets(PIPES[name], PIPES)) {
          try {
            await queryEndpoint(name, params, { timeoutMs: 30_000, retry: false });
          } catch (e) {
            failures.push(`${name} [${label}]: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    }, 600_000);

    const read = <T>(name: PipeName, params: Record<string, unknown>) =>
      queryEndpoint<T>(name, { workspace_id: WS, ...params } as never, { retry: false });

    it('gsc_kpis_totals reads only the committed version of each day', async () => {
      const rows = await read<Record<string, unknown>>('gsc_kpis_totals', { ...RANGE, prev_date_from: '2026-09-29', site_url: SITE_URL });
      expect(rows.sort((a, b) => String(a.period).localeCompare(String(b.period)))).toEqual([
        { period: 'current', clicks: 23, impressions: 230, ctr: 0.1, position: 3.09 },
        { period: 'previous', clicks: 4, impressions: 40, ctr: 0.1, position: 4 },
      ]);
    });

    it('bing_kpis_totals keeps the newest re-sent day (FINAL)', async () => {
      const rows = await read<Record<string, unknown>>('bing_kpis_totals', { ...RANGE, prev_date_from: '2026-09-29', site_url: BING_SITE });
      expect(rows).toEqual([{ period: 'current', clicks: 10, impressions: 100, ctr: 0.1, position: 2.3 }]);
    });

    it('ai_traffic_kpis counts visits from the rollup and keeps spoofed bots apart', async () => {
      const rows = await read<Record<string, unknown>>('ai_traffic_kpis', { ...RANGE, prev_date_from: '2026-09-29' });
      expect(rows).toEqual([{ period: 'current', bot_visits: 2, human_visits: 1, total_visits: 3, unique_pages: 2, unique_visitors: 3, spoofed_visits: 1 }]);
    });

    it('brand_leaderboard aggregates the mentions rollup for this workspace only', async () => {
      const rows = await read<Record<string, unknown>>('brand_leaderboard', RANGE);
      expect(rows.map((r) => ({
        brand_id: r.brand_id, brand_name: r.brand_name, mentions: r.mentions, executions_with_brand: r.executions_with_brand,
        avg_rank: r.avg_rank, avg_sentiment: r.avg_sentiment, share_of_voice: r.share_of_voice, is_own_brand: Boolean(r.is_own_brand),
      }))).toEqual([
        { brand_id: ACME, brand_name: 'Acme', mentions: 3, executions_with_brand: 2, avg_rank: 1.5, avg_sentiment: 50, share_of_voice: 75, is_own_brand: true },
        { brand_id: GLOBEX, brand_name: 'Globex', mentions: 1, executions_with_brand: 1, avg_rank: 2, avg_sentiment: 50, share_of_voice: 25, is_own_brand: false },
      ]);
    });

    it('brand_leaderboard over prompt_ids reads the raw events and agrees with the rollup', async () => {
      const rows = await read<Record<string, unknown>>('brand_leaderboard', { ...RANGE, prompt_ids: ['33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302'] });
      expect(rows.map((r) => [r.brand_name, r.mentions])).toEqual([['Acme', 3], ['Globex', 1]]);
    });
  });

  describe('deletes', () => {
    it('deletes a slice synchronously and reports an empty one', async () => {
      const slice = `workspace_id = '${WS}' AND toDate(visited_at) = '2026-10-02'`;
      expect(await deleteRows('ai_traffic_events', slice)).toBe(true);
      expect(await select<{ n: number }>(`SELECT count() AS n FROM ai_traffic_events WHERE ${slice}`)).toEqual([{ n: 0 }]);
      expect(await deleteRows('ai_traffic_events', slice)).toBe(false);
    });
  });
});
