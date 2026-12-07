import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, MOCK_FROM_WP, orchlyNotices, SITE, termNames, unique } from './helpers';

describe('content', () => {
  beforeAll(async () => {
    clearDebugLog();
    await connect();
  });

  afterAll(() => {
    expect(orchlyNotices()).toEqual([]);
  });

  it('creates a draft with terms, a featured image, imported inline images, an author and SEO values', async () => {
    const source = unique('doc');
    const { status, json: post } = await api('POST', 'content', {
      type: 'post',
      title: 'E2E <b>Post</b>',
      status: 'draft',
      excerpt: 'Short excerpt',
      content: `<!-- wp:paragraph --><p>Hello <a href="/old-target/">old</a></p><!-- /wp:paragraph -->
<!-- wp:image --><figure class="wp-block-image"><img src="${MOCK_FROM_WP}/img/${unique('inline')}.png" alt=""/></figure><!-- /wp:image -->`,
      categories: ['Orchly Test'],
      tags: ['alpha', 'beta'],
      featured_image: { url: `${MOCK_FROM_WP}/img/${unique('feature')}.png`, alt: 'Feature' },
      seo: { title: 'E2E SEO title', description: 'E2E description' },
      source_id: source,
    });
    expect(status).toBe(200);
    expect(post.status).toBe('draft');
    expect(post.title).toBe('E2E Post');
    expect(termNames(post, 'category')).toContain('Orchly Test');
    expect(termNames(post, 'post_tag').sort()).toEqual(['alpha', 'beta']);
    expect(post.featured_image?.url).toContain(`${SITE}/wp-content/uploads/`);
    expect(post.author).toEqual({ id: 1, name: 'admin' });
    expect(post.seo.overrides).toMatchObject({ title: 'E2E SEO title', description: 'E2E description' });
    expect(post.warnings).toEqual([]);

    const { json: full } = await api('GET', `content/${post.id}?include=content`);
    expect(full.content).toContain(`${SITE}/wp-content/uploads/`);
    expect(full.content).not.toContain('host.docker.internal');

    // A retry with the same source returns the same post untouched.
    const { json: again } = await api('POST', 'content', { type: 'post', title: 'Retry', content: 'x', source_id: source });
    expect(again.existing).toBe(true);
    expect(again.id).toBe(post.id);
    expect(again.title).toBe('E2E Post');

    // A status-only update changes the status and nothing else (3.x wiped taxonomy here).
    const { json: published } = await api('POST', `content/${post.id}`, { status: 'publish' });
    expect(published.status).toBe('publish');
    expect(termNames(published, 'category')).toContain('Orchly Test');
    expect(termNames(published, 'post_tag')).toHaveLength(2);
    expect(published.excerpt).toBe('Short excerpt');

    const { json: resolved } = await api('GET', `content/resolve?url=${encodeURIComponent(published.url)}`);
    expect(resolved.id).toBe(post.id);
  });

  it('creates nested pages and resolves them by URL', async () => {
    const parentSlug = unique('services');
    const { json: parent } = await api('POST', 'content', { type: 'page', title: 'Services', slug: parentSlug, content: '<p>Services</p>', status: 'publish' });
    const { json: child } = await api('POST', 'content', { type: 'page', title: 'Consulting', slug: 'consulting', parent: parent.id, content: '<p>Consulting</p>', status: 'publish' });
    expect(child.url).toBe(`${SITE}/${parentSlug}/consulting/`);
    const { json: resolved } = await api('GET', `content/resolve?url=${encodeURIComponent(child.url)}`);
    expect(resolved.id).toBe(child.id);
  });

  it('refuses URLs on other sites and the latest-posts home page', async () => {
    const foreign = await api('GET', `content/resolve?url=${encodeURIComponent('https://example.org/x/')}`);
    expect(foreign.status).toBe(400);
    expect(foreign.json.code).toBe('orchly_wrong_site');
    const home = await api('GET', `content/resolve?url=${encodeURIComponent(`${SITE}/`)}`);
    expect(home.status).toBe(404);
    expect(home.json.code).toBe('orchly_not_content');
  });

  it('validates input before writing anything', async () => {
    const cases: [unknown, string][] = [
      [{ type: 'nope', title: 'x' }, 'orchly_invalid_type'],
      [{ type: 'post' }, 'orchly_missing_title'],
      [{ type: 'post', title: 'x', status: 'live' }, 'orchly_invalid_status'],
      [{ type: 'post', title: 'x', date: 'not a date' }, 'orchly_invalid_date'],
      [{ type: 'post', title: 'x', author: 999999 }, 'orchly_invalid_author'],
      [{ type: 'post', title: 'x', terms: { genre: ['x'] } }, 'orchly_invalid_taxonomy'],
      [{ type: 'post', title: 'x', meta: { _edit_lock: '1' } }, 'orchly_protected_meta'],
      [{ type: 'post', title: 'x', seo: { robots: 'noindex, sometimes' } }, 'orchly_invalid_value'],
    ];
    for (const [body, code] of cases) {
      const { status, json } = await api('POST', 'content', body);
      expect(status, JSON.stringify(body)).toBe(400);
      expect(json.code, JSON.stringify(body)).toBe(code);
    }
  });

  it('imports media once per URL', async () => {
    const url = `${MOCK_FROM_WP}/img/${unique('media')}.png`;
    const first = await api('POST', 'media', { url, alt: 'Alt' });
    const second = await api('POST', 'media', { url });
    expect(first.status).toBe(200);
    expect(second.json.id).toBe(first.json.id);
    const notImage = await api('POST', 'media', { url: `${MOCK_FROM_WP}/api/plugins/wordpress/version` });
    expect(notImage.status).toBe(400);
  });

  it('lists terms, authors and post types without leaking email addresses', async () => {
    const terms = await api('GET', 'terms?taxonomy=category');
    expect(terms.json.some((t: any) => t.name === 'Orchly Test')).toBe(true);
    const authors = await api('GET', 'authors');
    expect(JSON.stringify(authors.json)).not.toContain('@');
    const types = await api('GET', 'post-types');
    expect(types.json.map((t: any) => t.name)).toEqual(expect.arrayContaining(['post', 'page']));
  });
});
