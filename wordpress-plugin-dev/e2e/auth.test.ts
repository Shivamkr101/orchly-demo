import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, clearDebugLog, connect, orchlyNotices, php } from './helpers';

describe('authentication and connection state', () => {
  beforeAll(async () => {
    clearDebugLog();
    await connect();
  });

  afterAll(async () => {
    await connect();
    expect(orchlyNotices()).toEqual([]);
  });

  it('reports status to a signed request', async () => {
    const { status, json } = await api('GET', 'status');
    expect(status).toBe(200);
    expect(json.api_version).toBeGreaterThanOrEqual(2);
    expect(json.site_url).toMatch(/^http:\/\/localhost:\d+\/$/);
    expect(json.capabilities).toEqual(expect.arrayContaining(['content.create', 'content.update', 'content.publish', 'seo.title', 'redirects', 'revert']));
    expect(json.permissions).toEqual({ create_content: true, publish_content: true, edit_content: true, seo: true, redirects: true, robots_txt: true });
    expect(json.user).toEqual({ id: 1, name: 'admin' });
  });

  it('rejects a request with no credentials', async () => {
    const { status, json } = await api('GET', 'status', undefined, { key: null });
    expect(status).toBe(401);
    expect(json.code).toMatch(/^orchly_/);
  });

  it('rejects a request signed with the wrong key', async () => {
    const { status, json } = await api('GET', 'status', undefined, { key: 'orchly_wp_WrongKeyWrongKeyWrongKeyWrong' });
    expect(status).toBe(401);
    expect(json.code).toBe('orchly_unauthorized');
  });

  it('refuses a cloned site that inherited the key', async () => {
    php(`Orchly\\Settings::update_connection(array('site' => 'production.example.com'));`);
    const { status, json } = await api('GET', 'status');
    expect(status).toBe(409);
    expect(json.code).toBe('orchly_site_mismatch');
    await connect();
  });

  it('refuses to act as a user who is no longer an administrator', async () => {
    const editorId = php(
      `$id = username_exists('e2e-editor') ?: wp_create_user('e2e-editor', wp_generate_password(), 'e2e-editor@example.com');
       (new WP_User($id))->set_role('editor');
       echo $id;`,
    );
    php(`Orchly\\Settings::update_connection(array('user_id' => ${Number(editorId)}));`);
    const { status, json } = await api('GET', 'status');
    expect(status).toBe(403);
    expect(json.code).toBe('orchly_user_forbidden');
    await connect();
  });

  it('says so when no key is saved in WordPress', async () => {
    php(`Orchly\\Settings::disconnect();`);
    const { status, json } = await api('GET', 'status');
    expect(status).toBe(401);
    expect(json.code).toBe('orchly_not_connected');
    await connect();
  });

  it('records a handshake error Orchly returns and keeps the site out of the connected state', async () => {
    const out = php(
      `Orchly\\Settings::set_key('orchly_wp_NotTheKeyTheMockExpects000000');
       Orchly\\Api\\Client::handshake();
       $c = Orchly\\Settings::connection();
       echo $c['error_code'] . '|' . (Orchly\\Settings::is_connected() ? 'connected' : 'not-connected');`,
    );
    expect(out).toBe('invalid_key|not-connected');
    await connect();
  });
});
