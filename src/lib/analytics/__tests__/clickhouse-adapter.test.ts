import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsQueryError, PipeParamError } from '../errors';
import { analytics, queryEndpoint } from '../query';
import { renderPipe } from '../render';
import { deleteRows, ingest } from '../write';

/*
 * The ClickHouse adapter over a mocked HTTP interface: what it sends (rendered SQL, settings in the
 * URL, credentials in headers), and that CLICKHOUSE_URL alone switches the backend. The SQL itself
 * is exercised against a real server by tests/clickhouse (CI job "ClickHouse backend").
 */
const WS = '11111111-1111-1111-1111-111111111111';
const KPI_PARAMS = { workspace_id: WS, date_from: '2026-10-01', date_to: '2026-10-31', prev_date_from: '2026-09-01' };
const json = (data: unknown[]) => new Response(JSON.stringify({ meta: [], data, rows: data.length }), { status: 200 });

describe('clickhouse adapter', () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    vi.stubEnv('CLICKHOUSE_URL', 'http://ch.example.com:8123/');
    vi.stubEnv('CLICKHOUSE_USER', 'orchly');
    vi.stubEnv('CLICKHOUSE_PASSWORD', 'secret');
    vi.stubEnv('CLICKHOUSE_DATABASE', 'analytics');
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const call = (i = 0) => {
    const [url, init] = fetchSpy.mock.calls[i];
    return { url: new URL(String(url)), init, body: String(init.body) };
  };

  it('is selected by CLICKHOUSE_URL and Tinybird otherwise', () => {
    expect(analytics().backend).toBe('clickhouse');
    vi.stubEnv('CLICKHOUSE_URL', '');
    expect(analytics().backend).toBe('tinybird');
  });

  it('runs the rendered endpoint SQL as FORMAT JSON with the database, settings and credentials', async () => {
    fetchSpy.mockResolvedValue(json([{ a: 1 }]));
    const params = KPI_PARAMS;
    expect(await queryEndpoint('ai_traffic_kpis', params)).toEqual([{ a: 1 }]);
    const { url, init, body } = call();
    expect(url.origin).toBe('http://ch.example.com:8123');
    expect(url.searchParams.get('database')).toBe('analytics');
    expect(url.searchParams.get('readonly')).toBe('2');
    expect(url.searchParams.get('output_format_json_quote_64bit_integers')).toBe('0');
    expect(url.searchParams.get('query')).toBeNull();
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'X-ClickHouse-User': 'orchly', 'X-ClickHouse-Key': 'secret' });
    expect(String(url)).not.toContain('secret');
    expect(body).toBe(`${renderPipe('ai_traffic_kpis', params).sql}\nFORMAT JSON`);
  });

  it('refuses a missing required parameter before any request, as Tinybird answers 400', async () => {
    const err = await queryEndpoint('gsc_kpis_totals', { workspace_id: WS }).catch((e) => e);
    expect(err).toBeInstanceOf(PipeParamError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('retries a 503 once and reports a query error with its status and body', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('busy', { status: 503 })).mockResolvedValueOnce(json([{ b: 2 }]));
    expect(await queryEndpoint('ai_traffic_kpis', KPI_PARAMS)).toEqual([{ b: 2 }]);

    fetchSpy.mockReset().mockResolvedValue(new Response('Code: 47. DB::Exception: Unknown identifier', { status: 404 }));
    const err = await queryEndpoint('ai_traffic_kpis', KPI_PARAMS).catch((e) => e);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(AnalyticsQueryError);
    expect(err.status).toBe(404);
    expect(err.message).toMatch(/^ClickHouse pipe ai_traffic_kpis failed: 404 Code: 47/);
  });

  it('ingests NDJSON with INSERT ... FORMAT JSONEachRow in the query parameter', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 200 }));
    const rows = [{ workspace_id: WS, n: 1 }, { workspace_id: WS, n: 2 }];
    expect(await ingest('slice_commits', rows, { wait: true })).toEqual({ successful_rows: 2, quarantined_rows: 0 });
    const { url, body } = call();
    expect(url.searchParams.get('query')).toBe('INSERT INTO `slice_commits` FORMAT JSONEachRow');
    expect(url.searchParams.get('date_time_input_format')).toBe('best_effort');
    expect(url.searchParams.get('input_format_skip_unknown_fields')).toBe('1');
    expect(body).toBe(rows.map((r) => JSON.stringify(r)).join('\n'));
    expect(await ingest('slice_commits', [])).toEqual({ successful_rows: 0, quarantined_rows: 0 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('counts before deleting, skips an empty slice and deletes synchronously otherwise', async () => {
    fetchSpy.mockResolvedValueOnce(json([{ n: 0 }]));
    expect(await deleteRows('ai_traffic_events', `workspace_id = '${WS}'`)).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(call(0).body).toBe(`SELECT count() AS n FROM \`ai_traffic_events\` WHERE workspace_id = '${WS}'\nFORMAT JSON`);

    fetchSpy.mockReset().mockResolvedValueOnce(json([{ n: '3' }])).mockResolvedValueOnce(new Response('', { status: 200 }));
    expect(await deleteRows('ai_traffic_events', `workspace_id = '${WS}'`)).toBe(true);
    expect(call(1).body).toBe(`DELETE FROM \`ai_traffic_events\` WHERE workspace_id = '${WS}'`);
    expect(call(1).url.searchParams.get('lightweight_deletes_sync')).toBe('2');
  });

  it('falls back to a synchronous mutation where lightweight DELETE is not supported', async () => {
    fetchSpy
      .mockResolvedValueOnce(json([{ n: 1 }]))
      .mockResolvedValueOnce(new Response('Code: 48. DB::Exception: Lightweight delete is not supported. (NOT_IMPLEMENTED)', { status: 500 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    expect(await deleteRows('audit_url_snapshots', `workspace_id = '${WS}'`)).toBe(true);
    expect(call(2).body).toBe(`ALTER TABLE \`audit_url_snapshots\` DELETE WHERE workspace_id = '${WS}'`);
    expect(call(2).url.searchParams.get('mutations_sync')).toBe('2');
  });

});
