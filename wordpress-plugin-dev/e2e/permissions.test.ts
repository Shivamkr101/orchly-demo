import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, mockRequests, orchlyNotices, php, setPermissions, unique } from './helpers';

describe('permissions a site owner sets', () => {
  let page: any;

  beforeAll(async () => {
    clearDebugLog();
    await connect();
    setPermissions([]);
    page = (await api('POST', 'content', { type: 'page', title: 'Permissions page', slug: unique('perm'), content: '<p>x</p>', status: 'publish' })).json;
  });

  afterAll(() => {
    setPermissions([]);
    expect(orchlyNotices()).toEqual([]);
  });

  it('saves drafts but refuses to publish when publishing is off', async () => {
    setPermissions(['publish_content']);
    const draft = await api('POST', 'content', { type: 'post', title: 'Draft only', status: 'draft' });
    expect(draft.status).toBe(200);
    const live = await api('POST', 'content', { type: 'post', title: 'Live', status: 'publish' });
    expect(live.status).toBe(403);
    expect(live.json.code).toBe('orchly_not_allowed');
    const promote = await api('POST', `content/${draft.json.id}`, { status: 'publish' });
    expect(promote.json.code).toBe('orchly_not_allowed');
    expect(php(`echo get_post_status(${draft.json.id});`)).toBe('draft');
    const { json: status } = await api('GET', 'status');
    expect(status.capabilities).not.toContain('content.publish');
    expect(status.permissions.publish_content).toBe(false);
  });

  it('refuses creating and editing when each is off', async () => {
    setPermissions(['create_content']);
    expect((await api('POST', 'content', { type: 'post', title: 'Nope' })).json.code).toBe('orchly_not_allowed');
    expect((await api('POST', `content/${page.id}`, { excerpt: 'Still editable' })).status).toBe(200);

    setPermissions(['edit_content']);
    expect((await api('POST', `content/${page.id}`, { excerpt: 'Not now' })).json.code).toBe('orchly_not_allowed');
    const body = (await api('POST', 'changes', { changes: [{ field: 'content', target: { post_id: page.id }, value: '<p>y</p>' }] })).json.results[0];
    expect(body.error.code).toBe('orchly_not_allowed');
    expect((await api('POST', 'content', { type: 'post', title: 'Create still works', status: 'draft' })).status).toBe(200);
  });

  it('refuses SEO, redirect and robots.txt changes when each is off, and drops their capabilities', async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['seo', { field: 'title', target: { post_id: page.id }, value: 'Blocked' }, 'seo.title'],
      ['redirects', { field: 'redirect', key: `/${unique('blocked')}`, value: { to: '/', status: 301 } }, 'redirects'],
      ['robots_txt', { field: 'robots_txt', value: 'User-agent: *\n' }, 'robots_txt'],
    ];
    for (const [permission, change, capability] of cases) {
      setPermissions([permission]);
      const result = (await api('POST', 'changes', { changes: [change] })).json.results[0];
      expect(result.error?.code, permission).toBe('orchly_not_allowed');
      expect((await api('GET', 'status')).json.capabilities, permission).not.toContain(capability);
    }
    setPermissions(['seo']);
    const withSeo = await api('POST', 'content', { type: 'post', title: 'SEO blocked', seo: { title: 'x' } });
    expect(withSeo.json.code).toBe('orchly_not_allowed');
  });

  it('still lets a change be undone after its permission is turned off', async () => {
    setPermissions([]);
    const applied = (await api('POST', 'changes', { changes: [{ field: 'title', target: { post_id: page.id }, value: 'Undo me later' }] })).json.results[0];
    setPermissions(['seo']);
    expect((await api('POST', 'changes/revert', { ids: [applied.change_id] })).json.results[0].ok).toBe(true);
  });

  it('tells Orchly about every permission on the handshake', async () => {
    setPermissions(['robots_txt']);
    await connect();
    const [handshake] = await mockRequests('/api/plugins/wordpress/handshake');
    expect(handshake.body.permissions).toMatchObject({ robots_txt: false, seo: true });
    expect(handshake.body.capabilities).not.toContain('robots_txt');
  });
});
