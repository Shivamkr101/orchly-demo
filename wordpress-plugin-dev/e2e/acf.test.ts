import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, orchlyNotices, php, wp } from './helpers';

/** The field group is registered by the test mu-plugin: `e2e_subtitle` (field_e2e_subtitle) on posts. */
describe('Advanced Custom Fields', () => {
  beforeAll(async () => {
    clearDebugLog();
    wp('plugin', 'activate', 'advanced-custom-fields');
    await connect();
  });

  afterAll(() => {
    wp('plugin', 'deactivate', 'advanced-custom-fields');
    expect(orchlyNotices()).toEqual([]);
  });

  it('reports ACF to Orchly', async () => {
    const { json } = await api('GET', 'status');
    expect(json.acf).toMatch(/^\d/);
    expect(json.capabilities).toContain('content.acf');
  });

  it('writes a field through ACF by name, reads it back, and undoes an update', async () => {
    const created = await api('POST', 'content', { type: 'post', title: 'ACF post', status: 'draft', acf: { e2e_subtitle: 'First' } });
    expect(created.status).toBe(200);
    const id = created.json.id;
    expect(php(`echo get_field('e2e_subtitle', ${id});`)).toBe('First');
    expect((await api('GET', `content/${id}?include=acf`)).json.acf).toMatchObject({ e2e_subtitle: 'First' });

    await api('POST', `content/${id}`, { acf: { e2e_subtitle: 'Second' } });
    expect(php(`echo get_field('e2e_subtitle', ${id});`)).toBe('Second');

    const { json: log } = await api('GET', `changes?target_id=${id}&per_page=10`);
    const update = log.items.find((c: any) => c.kind === 'publish' && c.field === 'update');
    expect(update.after).toEqual({ 'acf:field_e2e_subtitle': 'Second' });
    expect((await api('POST', 'changes/revert', { ids: [update.id] })).json.results[0].ok).toBe(true);
    expect(php(`echo get_field('e2e_subtitle', ${id});`)).toBe('First');
  });

  it('rejects a field ACF does not know before writing anything', async () => {
    const { status, json } = await api('POST', 'content', { type: 'post', title: 'Unknown field', acf: { not_a_field: 'x' } });
    expect(status).toBe(400);
    expect(json.code).toBe('orchly_unknown_acf_field');
  });
});
