import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, orchlyNotices, php, SITE, unique } from './helpers';

describe('redirects and robots.txt', () => {
  let target: any;

  beforeAll(async () => {
    clearDebugLog();
    await connect();
    target = (await api('POST', 'content', { type: 'page', title: 'Redirect target', slug: unique('target'), content: '<p>x</p>', status: 'publish' })).json;
  });

  afterAll(() => {
    php(`@unlink(ABSPATH . 'robots.txt');`);
    expect(orchlyNotices()).toEqual([]);
  });

  it('redirects with 301 case-insensitively, serves 410, and stops after undo', async () => {
    const from = `/${unique('Old-Page')}`;
    const gone = `/${unique('gone')}`;
    const { json } = await api('POST', 'changes', {
      changes: [
        { field: 'redirect', key: `${SITE}${from}/`, value: { to: new URL(target.url).pathname, status: 301 } },
        { field: 'redirect', key: gone, value: { to: '', status: 410 } },
      ],
    });
    expect(json.results.every((r: any) => r.ok)).toBe(true);

    const moved = await fetch(`${SITE}${from.toLowerCase()}`, { redirect: 'manual' });
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe(target.url);
    expect(moved.headers.get('x-redirect-by')).toBe('Orchly');
    expect((await fetch(`${SITE}${from.toUpperCase()}/`, { redirect: 'manual' })).status).toBe(301);
    expect((await fetch(`${SITE}${gone}/`, { redirect: 'manual' })).status).toBe(410);

    const list = await api('GET', 'redirects');
    expect(list.json.items.length).toBeGreaterThanOrEqual(2);

    await api('POST', 'changes/revert', { ids: json.results.map((r: any) => r.change_id) });
    expect((await fetch(`${SITE}${from.toLowerCase()}`, { redirect: 'manual' })).status).toBe(404);
  });

  it('redirects everything under a prefix, carries the rest of the path, and counts hits', async () => {
    const base = unique('old-blog');
    const { json } = await api('POST', 'changes', { changes: [{ field: 'redirect', key: `/${base}/*`, value: { to: '/new-blog/*', status: 301 } }] });
    expect(json.results[0].ok).toBe(true);

    const deep = await fetch(`${SITE}/${base}/2024/post-a/`, { redirect: 'manual' });
    expect(deep.status).toBe(301);
    expect(deep.headers.get('location')).toBe(`${SITE}/new-blog/2024/post-a`);
    const root = await fetch(`${SITE}/${base}/`, { redirect: 'manual' });
    expect(root.headers.get('location')).toBe(`${SITE}/new-blog/`);
    expect((await fetch(`${SITE}/${base}er/x/`, { redirect: 'manual' })).status).toBe(404);

    const rule = (await api('GET', 'redirects')).json.items.find((r: any) => r.source === `/${base}/*`);
    expect(rule).toMatchObject({ match: 'prefix', hits: 2 });
    expect(rule.last_hit_at).toMatch(/Z$/);

    const loop = (await api('POST', 'changes', { changes: [{ field: 'redirect', key: `/${base}/*`, value: { to: `/${base}/deeper/*` } }] })).json.results[0];
    expect(loop.error.code).toBe('orchly_redirect_loop');
    const wildcardOnExact = (await api('POST', 'changes', { changes: [{ field: 'redirect', key: `/${base}-exact`, value: { to: '/x/*' } }] })).json.results[0];
    expect(wildcardOnExact.error.code).toBe('orchly_invalid_redirect');

    await api('POST', 'changes/revert', { ids: [json.results[0].change_id] });
    expect((await fetch(`${SITE}/${base}/2024/post-a/`, { redirect: 'manual' })).status).toBe(404);
  });

  it('refuses a redirect that would loop through another rule', async () => {
    const a = `/${unique('a')}`;
    const b = `/${unique('b')}`;
    const first = (await api('POST', 'changes', { changes: [{ field: 'redirect', key: a, value: { to: b } }] })).json.results[0];
    const loop = (await api('POST', 'changes', { changes: [{ field: 'redirect', key: b, value: { to: a } }] })).json.results[0];
    expect(first.ok).toBe(true);
    expect(loop.error.code).toBe('orchly_redirect_loop');
    await api('POST', 'changes/revert', { ids: [first.change_id] });
  });

  it('overrides robots.txt and restores it on undo', async () => {
    const { json } = await api('POST', 'changes', { changes: [{ field: 'robots_txt', value: 'User-agent: *\nDisallow: /e2e-private/\n' }] });
    expect(await (await fetch(`${SITE}/robots.txt`)).text()).toContain('Disallow: /e2e-private/');
    await api('POST', 'changes/revert', { ids: [json.results[0].change_id] });
    expect(await (await fetch(`${SITE}/robots.txt`)).text()).not.toContain('e2e-private');
  });

  it('does not offer robots.txt when a physical file overrides WordPress', async () => {
    php(`file_put_contents(ABSPATH . 'robots.txt', "User-agent: *\\nAllow: /\\n");`);
    const status = await api('GET', 'status');
    expect(status.json.capabilities).not.toContain('robots_txt');
    const refused = (await api('POST', 'changes', { changes: [{ field: 'robots_txt', value: 'x' }] })).json.results[0];
    expect(refused.error.code).toBe('orchly_robots_unavailable');
    php(`@unlink(ABSPATH . 'robots.txt');`);
    expect((await api('GET', 'status')).json.capabilities).toContain('robots_txt');
  });
});
