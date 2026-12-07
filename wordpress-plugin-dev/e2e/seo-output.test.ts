import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, headTags, orchlyNotices, page, SEO_PLUGINS, unique, useSeoPlugin } from './helpers';

/**
 * The property that matters most for Site Health fixes: whatever SEO plugin owns the head, a page
 * ends up with exactly one tag per field, carrying Orchly's value.
 */
describe('SEO output through every supported SEO plugin', () => {
  let target: any;
  const canonical = () => target.url;

  beforeAll(async () => {
    clearDebugLog();
    useSeoPlugin(null);
    await connect();
    const { json } = await api('POST', 'content', { type: 'page', title: 'SEO page', slug: unique('seo'), content: '<p>SEO body</p>', status: 'publish' });
    target = json;
    const xss = JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', name: '</script><script>alert(1)</script>' });
    const { json: applied } = await api('POST', 'changes', {
      changes: [
        { field: 'title', target: { post_id: target.id }, value: 'SEO title | Orchly' },
        { field: 'description', target: { post_id: target.id }, value: 'SEO description from Orchly' },
        { field: 'canonical', target: { post_id: target.id }, value: target.url },
        { field: 'og_title', target: { post_id: target.id }, value: 'OG title from Orchly' },
        { field: 'schema', target: { post_id: target.id }, value: { mode: 'append', json: xss } },
      ],
    });
    expect(applied.results.every((r: any) => r.ok)).toBe(true);
  });

  afterAll(() => {
    useSeoPlugin(null);
    expect(orchlyNotices()).toEqual([]);
  });

  const setRobots = async (value: string) => {
    const { json } = await api('POST', 'changes', { changes: [{ field: 'robots', target: { post_id: target.id }, value }] });
    expect(json.results[0].ok).toBe(true);
  };

  for (const mode of ['noindex', 'index'] as const) {
    for (const plugin of [null, ...SEO_PLUGINS]) {
      it(`${plugin ?? 'no SEO plugin'}, ${mode} page`, async () => {
        await setRobots(mode === 'noindex' ? 'noindex, follow, max-image-preview:large' : 'index, follow');
        useSeoPlugin(plugin);
        const tags = headTags((await page(new URL(target.url).pathname)).html);

        expect(tags.titles).toEqual(['SEO title | Orchly']);
        expect(tags.descriptions).toEqual(['SEO description from Orchly']);
        expect(tags.robots.length).toBeLessThanOrEqual(1);
        expect(tags.ogTitles.length).toBeLessThanOrEqual(1);
        if (tags.ogTitles.length) expect(tags.ogTitles[0]).toBe('OG title from Orchly');
        expect(tags.orchlySchemas).toBe(1);

        if (mode === 'noindex') {
          expect(tags.robots[0]).toContain('noindex');
          // Several SEO plugins leave the canonical out of a noindex page by design.
          expect(tags.canonicals.length).toBeLessThanOrEqual(1);
          if (tags.canonicals.length) expect(tags.canonicals[0]).toBe(canonical());
        } else {
          if (tags.robots.length) expect(tags.robots[0]).not.toContain('noindex');
          expect(tags.canonicals).toEqual([canonical()]);
        }
      });
    }
  }

  it('escapes schema so a value can never close the script tag', async () => {
    useSeoPlugin(null);
    const { html } = await page(new URL(target.url).pathname);
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('\\u003C/script\\u003E');
  });

  it('escapes the title WordPress prints when no SEO plugin is active', async () => {
    useSeoPlugin(null);
    const { json } = await api('POST', 'changes', { changes: [{ field: 'title', target: { post_id: target.id }, value: 'Plans "A" & B < C' }] });
    const { html } = await page(new URL(target.url).pathname);
    expect(headTags(html).rawTitles[0]).toBe('Plans &quot;A&quot; &amp; B &lt; C');
    await api('POST', 'changes/revert', { ids: [json.results[0].change_id] });
  });

  it('adds at most one database query to a page with Orchly SEO values', async () => {
    useSeoPlugin(null);
    const tags = headTags((await page(new URL(target.url).pathname)).html);
    expect(Number.isNaN(tags.queries)).toBe(false);
    expect(tags.queries).toBeLessThanOrEqual(1);
  });
});
