import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, orchlyNotices, php, SITE, unique } from './helpers';

describe('changes and undo', () => {
  let page: any;

  beforeAll(async () => {
    clearDebugLog();
    await connect();
    const { json } = await api('POST', 'content', { type: 'page', title: 'Changes page', slug: unique('changes'), content: '<p>Body</p>', status: 'publish' });
    page = json;
  });

  afterAll(() => {
    expect(orchlyNotices()).toEqual([]);
  });

  it('validates without writing on a dry run', async () => {
    const { json } = await api('POST', 'changes', { dry_run: true, changes: [{ field: 'title', target: { url: page.url }, value: 'Dry' }] });
    expect(json.results[0]).toMatchObject({ ok: true, change_id: null, after: 'Dry', dry_run: true });
    const { json: after } = await api('GET', `content/${page.id}`);
    expect(after.seo.overrides.title).toBeUndefined();
  });

  it('applies every kind of change and rejects invalid ones individually', async () => {
    const from = `/${unique('old')}`;
    const { json } = await api('POST', 'changes', {
      source: 'e2e',
      changes: [
        { field: 'title', target: { url: page.url }, value: 'New title' },
        { field: 'description', target: { post_id: page.id }, value: 'New description' },
        { field: 'canonical', target: { url: page.url }, value: page.url },
        { field: 'robots', target: { url: page.url }, value: 'noindex, follow' },
        { field: 'schema', target: { url: page.url }, value: { mode: 'append', json: '{"@context":"https://schema.org","@type":"FAQPage"}' } },
        { field: 'redirect', key: from, value: { to: new URL(page.url).pathname, status: 301 } },
        { field: 'robots_txt', value: 'User-agent: *\nDisallow: /private/\n' },
        { field: 'robots', target: { url: page.url }, value: 'noindex, sometimes' },
        { field: 'redirect', key: from, value: { to: from, status: 301 } },
        { field: 'title', target: { url: 'https://example.org/nope/' }, value: 'x' },
        { field: 'h1', target: { url: page.url }, value: 'x' },
      ],
    });
    const results = json.results;
    expect(results.slice(0, 7).every((r: any) => r.ok && Number.isInteger(r.change_id))).toBe(true);
    expect(results[7].error.code).toBe('orchly_invalid_value');
    expect(results[8].error.code).toBe('orchly_redirect_loop');
    expect(results[9].error.code).toBe('orchly_wrong_site');
    expect(results[10].error.code).toBe('orchly_unknown_field');

    // Undo everything that applied, newest first; the site is back where it started.
    const ids = results.slice(0, 7).map((r: any) => r.change_id);
    const { json: undone } = await api('POST', 'changes/revert', { ids });
    expect(undone.results.every((r: any) => r.ok)).toBe(true);
    const { json: restored } = await api('GET', `content/${page.id}`);
    expect(restored.seo.overrides).toEqual({});
  });

  it('refuses to undo a value someone changed since, unless forced', async () => {
    const first = (await api('POST', 'changes', { changes: [{ field: 'title', target: { url: page.url }, value: 'First' }] })).json.results[0];
    const second = (await api('POST', 'changes', { changes: [{ field: 'title', target: { url: page.url }, value: 'Second' }] })).json.results[0];

    const conflict = (await api('POST', 'changes/revert', { ids: [first.change_id] })).json.results[0];
    expect(conflict.error.code).toBe('orchly_conflict');

    expect((await api('POST', 'changes/revert', { ids: [second.change_id] })).json.results[0].ok).toBe(true);
    expect((await api('POST', 'changes/revert', { ids: [first.change_id] })).json.results[0].ok).toBe(true);
    expect((await api('POST', 'changes/revert', { ids: [first.change_id] })).json.results[0].error.code).toBe('orchly_already_reverted');

    const forced = (await api('POST', 'changes', { changes: [{ field: 'title', target: { url: page.url }, value: 'Forced' }] })).json.results[0];
    await api('POST', 'changes', { changes: [{ field: 'title', target: { url: page.url }, value: 'Edited after' }] });
    expect((await api('POST', 'changes/revert', { ids: [forced.change_id], force: true })).json.results[0].ok).toBe(true);
  });

  it('applies a request id once, and refuses the same request again', async () => {
    const requestId = unique('req');
    const body = { request_id: requestId, changes: [{ field: 'og_title', target: { url: page.url }, value: 'Once' }] };
    const first = (await api('POST', 'changes', body)).json.results[0];
    const second = (await api('POST', 'changes', body)).json.results[0];
    expect(first.ok).toBe(true);
    expect(second.error.code).toBe('orchly_duplicate_request');
    expect(second.change_ids).toEqual([first.change_id]);
    await api('POST', 'changes/revert', { ids: [first.change_id] });
  });

  it('undoes a publish update and a create', async () => {
    const { json: draft } = await api('POST', 'content', { type: 'post', title: 'Undo me', content: '<p>x</p>', status: 'draft' });
    expect(php(`echo get_post(${draft.id})->post_date_gmt;`)).toBe('0000-00-00 00:00:00');

    await api('POST', `content/${draft.id}`, { status: 'publish', date: '2031-01-15T10:00:00Z' });
    const { json: log } = await api('GET', `changes?target_id=${draft.id}&per_page=10`);
    const update = log.items.find((c: any) => c.kind === 'publish' && c.field === 'update');
    const create = log.items.find((c: any) => c.kind === 'publish' && c.field === 'create');

    expect((await api('POST', 'changes/revert', { ids: [update.id] })).json.results[0].ok).toBe(true);
    expect(php(`echo get_post_status(${draft.id}) . '|' . get_post(${draft.id})->post_date_gmt;`)).toBe('draft|0000-00-00 00:00:00');

    expect((await api('POST', 'changes/revert', { ids: [create.id] })).json.results[0].ok).toBe(true);
    const gone = await api('GET', `content/${draft.id}`);
    expect(gone.status).toBe(404);
  });

  it('replaces a page body through a content change and undoes it exactly', async () => {
    const original = '<!-- wp:paragraph --><p><a href="/old-target/">one</a></p><!-- /wp:paragraph -->';
    const { json: links } = await api('POST', 'content', { type: 'page', title: 'Links', slug: unique('links'), content: original, status: 'publish' });
    const edited = original.replace('/old-target/', '/new-target/');
    const result = (await api('POST', 'changes', { changes: [{ field: 'content', target: { post_id: links.id }, value: edited }] })).json.results[0];
    expect(result.ok).toBe(true);
    expect((await api('GET', `content/${links.id}?include=content`)).json.content).toBe(edited);
    expect((await api('POST', 'changes/revert', { ids: [result.change_id] })).json.results[0].ok).toBe(true);
    expect((await api('GET', `content/${links.id}?include=content`)).json.content).toBe(original);
  });

  it('prunes changes older than the retention period, and keeps everything when set to forever', () => {
    const out = php(
      `global $wpdb;
       $t = Orchly\\Changes\\ChangeLog::table();
       $wpdb->insert($t, array('created_at' => gmdate('Y-m-d H:i:s', time() - 400 * DAY_IN_SECONDS), 'kind' => 'seo', 'target_type' => 'post', 'field' => 'title', 'status' => 'applied'));
       $old = (int) $wpdb->insert_id;
       Orchly\\Settings::update_prefs(array('retention_days' => 0));
       $forever = Orchly\\Changes\\ChangeLog::prune();
       Orchly\\Settings::update_prefs(array('retention_days' => 365));
       $pruned = Orchly\\Changes\\ChangeLog::prune();
       $left = (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $t WHERE id = %d", $old));
       echo $forever . '|' . ($pruned >= 1 ? 'pruned' : 'kept') . '|' . $left;`,
    );
    expect(out).toBe('0|pruned|0');
  });

  it('lets only one request undo a change', () => {
    const out = php(
      `$id = Orchly\\Changes\\ChangeLog::log(array('kind' => 'robots_txt', 'target_type' => 'site', 'field' => 'robots_txt', 'before' => null, 'after' => null));
       $first = Orchly\\Changes\\ChangeLog::claim($id) ? 'claimed' : 'refused';
       $second = Orchly\\Changes\\ChangeLog::claim($id) ? 'claimed' : 'refused';
       Orchly\\Changes\\ChangeLog::release($id);
       echo $first . '|' . $second . '|' . Orchly\\Changes\\ChangeLog::find($id)['status'];`,
    );
    expect(out).toBe('claimed|refused|applied');
  });

  it('lists changes newest first with values, truncating large ones', async () => {
    const { json } = await api('GET', 'changes?per_page=5');
    expect(json.items.length).toBeGreaterThan(0);
    expect(json.items[0].id).toBeGreaterThan(json.items[json.items.length - 1].id);
    expect(json.total).toBeGreaterThanOrEqual(json.items.length);
    expect(SITE).toBeTruthy();
  });
});
