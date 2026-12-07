import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, deactivatePlugins, headTags, orchlyNotices, page, unique, UNSUPPORTED_SEO_PLUGINS, useSeoPlugin, wp } from './helpers';

const installed = (slug: string) => {
  try {
    wp('plugin', 'is-installed', slug);
    return true;
  } catch {
    return false;
  }
};

/**
 * With an SEO plugin Orchly has no adapter for, a value Orchly printed could sit beside that plugin's tag
 * for the same field. So SEO changes must be refused, SEO output must stop, and Orchly must be told.
 */
describe('SEO plugins Orchly cannot write through', () => {
  let target: any;

  beforeAll(async () => {
    clearDebugLog();
    useSeoPlugin(null);
    await connect();
    target = (await api('POST', 'content', { type: 'page', title: 'Unsupported SEO page', slug: unique('unsupported'), content: '<p>x</p>', status: 'publish' })).json;
    const { json } = await api('POST', 'changes', {
      changes: [{ field: 'schema', target: { post_id: target.id }, value: { mode: 'append', json: '{"@context":"https://schema.org","@type":"FAQPage"}' } }],
    });
    expect(json.results[0].ok).toBe(true);
  });

  afterAll(() => {
    useSeoPlugin(null);
    expect(orchlyNotices()).toEqual([]);
  });

  for (const [slug, name] of UNSUPPORTED_SEO_PLUGINS) {
    it.skipIf(!installed(slug))(`${name}: detected, SEO changes refused, output stopped`, async () => {
      useSeoPlugin(slug);
      try {
        const { json: status } = await api('GET', 'status');
        expect(status.seo_plugin).toMatchObject({ id: 'unsupported', name });
        expect(status.seo_plugins).toEqual(expect.arrayContaining([expect.objectContaining({ name, supported: false })]));
        expect(status.capabilities.filter((c: string) => c.startsWith('seo.'))).toEqual([]);

        const result = (await api('POST', 'changes', { changes: [{ field: 'title', target: { post_id: target.id }, value: 'Refused' }] })).json.results[0];
        expect(result.error.code).toBe('orchly_seo_unsupported');

        expect(headTags((await page(new URL(target.url).pathname)).html).orchlySchemas).toBe(0);
      } finally {
        deactivatePlugins([slug]);
      }
    });
  }

  it('turns SEO back on once the plugin is gone', async () => {
    const { json: status } = await api('GET', 'status');
    expect(status.capabilities).toContain('seo.title');
    expect(headTags((await page(new URL(target.url).pathname)).html).orchlySchemas).toBe(1);
  });
});
