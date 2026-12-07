import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearDebugLog, connect, KEY, mockConfig, mockReset, mockRequests, orchlyNotices, php, SITE } from './helpers';

async function login(): Promise<string> {
  const res = await fetch(`${SITE}/wp-login.php`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: 'wordpress_test_cookie=WP%20Cookie%20check' },
    body: new URLSearchParams({ log: 'admin', pwd: 'admin', 'wp-submit': 'Log In', testcookie: '1', redirect_to: `${SITE}/wp-admin/` }),
  });
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  expect(cookies.some((c) => c.startsWith('wordpress_logged_in_'))).toBe(true);
  return cookies.join('; ');
}

describe('admin screens', () => {
  let cookie = '';

  beforeAll(async () => {
    clearDebugLog();
    await connect();
    cookie = await login();
  });

  afterAll(async () => {
    await connect();
    expect(orchlyNotices()).toEqual([]);
  });

  for (const tab of ['overview', 'changes', 'redirects', 'settings']) {
    it(`renders the ${tab} screen`, async () => {
      const res = await fetch(`${SITE}/wp-admin/admin.php?page=orchly&tab=${tab}`, { headers: { Cookie: cookie } });
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(html).toContain('class="orchly-app"');
      expect(html).not.toMatch(/Fatal error|Warning:|Notice:/);
    });
  }

  it('connects through the settings form with a nonce, and rejects a malformed key', async () => {
    await mockReset({ key: KEY });
    php(`Orchly\\Settings::disconnect();`);
    const form = await (await fetch(`${SITE}/wp-admin/admin.php?page=orchly&tab=settings`, { headers: { Cookie: cookie } })).text();
    const nonce = form.match(/name="action" value="orchly_connect"[\s\S]*?name="_wpnonce" value="([a-f0-9]+)"/)?.[1];
    expect(nonce).toBeTruthy();

    const submit = (key: string) =>
      fetch(`${SITE}/wp-admin/admin-post.php`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ action: 'orchly_connect', _wpnonce: nonce!, return_tab: 'settings', orchly_key: key }),
      });

    expect((await submit('not-a-key')).status).toBe(302);
    expect(php(`echo Orchly\\Settings::has_key() ? 'yes' : 'no';`)).toBe('no');

    expect((await submit(KEY)).status).toBe(302);
    expect(php(`echo Orchly\\Settings::is_connected() ? 'yes' : 'no';`)).toBe('yes');
    expect((await mockRequests('/api/plugins/wordpress/handshake')).length).toBeGreaterThan(0);
  });

  it('saves permissions from the settings form', async () => {
    const form = await (await fetch(`${SITE}/wp-admin/admin.php?page=orchly&tab=settings`, { headers: { Cookie: cookie } })).text();
    const nonce = form.match(/name="action" value="orchly_save_settings"[\s\S]*?name="_wpnonce" value="([a-f0-9]+)"/)?.[1];
    expect(nonce).toBeTruthy();
    const res = await fetch(`${SITE}/wp-admin/admin-post.php`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        action: 'orchly_save_settings',
        _wpnonce: nonce!,
        track_bots: '1',
        track_referrals: '1',
        seo_output: '1',
        'permissions[create_content]': '1',
        'permissions[edit_content]': '1',
        'permissions[seo]': '1',
      }),
    });
    expect(res.status).toBe(302);
    const prefs = JSON.parse(php(`echo wp_json_encode(Orchly\\Settings::prefs());`));
    expect(prefs.retention_days).toBe(365);
    expect(prefs.permissions).toEqual({ create_content: true, publish_content: false, edit_content: true, seo: true, redirects: false, robots_txt: false });
    expect(form).not.toContain('name="retention_days"');
    php(`Orchly\\Settings::update_prefs(array('permissions' => array('publish_content' => true, 'redirects' => true, 'robots_txt' => true)));`);
  });

  it('renders the overview without calling Orchly, then loads fresh numbers, caches them briefly, and falls back when Orchly is down', async () => {
    await connect();
    php(`delete_option('orchly_stats_last'); delete_transient('orchly_stats');`);
    const statsCalls = async () => (await mockRequests('/api/plugins/wordpress/stats')).length;

    const html = await (await fetch(`${SITE}/wp-admin/admin.php?page=orchly&tab=overview`, { headers: { Cookie: cookie } })).text();
    expect(html).toContain('data-orchly-stats');
    expect(await statsCalls()).toBe(0);

    const nonce = html.match(/"statsNonce":"([a-f0-9]+)"/)?.[1];
    expect(nonce).toBeTruthy();
    const load = async () =>
      (await fetch(`${SITE}/wp-admin/admin-ajax.php`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ action: 'orchly_stats', nonce: nonce! }),
      })).json();

    const first = await load();
    expect(first.success).toBe(true);
    expect(first.data.stale).toBe(false);
    expect(first.data.stats.ai_traffic.crawler_visits.total).toBe(1234);
    expect(await statsCalls()).toBe(1);

    await load();
    expect(await statsCalls()).toBe(1);

    php(`delete_transient('orchly_stats');`);
    await mockConfig({ statsStatus: 503 });
    const down = await load();
    expect(down.data.stale).toBe(true);
    expect(down.data.stats.ai_traffic.crawler_visits.total).toBe(1234);
    await mockConfig({ statsStatus: 200 });

    const refreshed = await (await fetch(`${SITE}/wp-admin/admin.php?page=orchly&tab=overview`, { headers: { Cookie: cookie } })).text();
    // The next render starts from the saved answer, embedded in the page, without waiting on Orchly.
    expect(refreshed).toMatch(/id="orchly-stats-initial">[^<]*"total":1234/);
  });

  it('refuses the connect form without a valid nonce', async () => {
    const res = await fetch(`${SITE}/wp-admin/admin-post.php`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ action: 'orchly_connect', _wpnonce: 'bad', orchly_key: KEY }),
    });
    expect([403, 200]).toContain(res.status);
    expect(await res.text()).toMatch(/link you followed has expired|Are you sure/i);
  });
});

describe('updates from Orchly', () => {
  beforeAll(async () => {
    await connect();
  });

  const offered = () =>
    php(
      `delete_transient('orchly_update_info');
       delete_site_transient('update_plugins');
       wp_update_plugins();
       $t = get_site_transient('update_plugins');
       echo isset($t->response['orchly/orchly.php']) ? $t->response['orchly/orchly.php']->new_version : 'none';`,
    );

  it('offers no update for the installed version', async () => {
    const installed = php(`echo ORCHLY_VERSION;`);
    await mockConfig({ version: installed });
    expect(offered()).toBe('none');
  });

  it('installs an update only when the download matches the checksum Orchly published', async () => {
    const check = () =>
      php(
        `delete_transient('orchly_update_info');
         $info = Orchly\\Updates\\Updater::remote();
         $r = Orchly\\Updates\\Updater::verify_download(false, $info['download_url']);
         if (is_string($r)) { @unlink($r); echo 'verified'; } else { echo is_wp_error($r) ? $r->get_error_code() : 'untouched'; }`,
      );
    await mockConfig({ packageSha256: null });
    expect(check()).toBe('verified');
    await mockConfig({ packageSha256: '0'.repeat(64) });
    expect(check()).toBe('orchly_package_mismatch');
    await mockConfig({ packageSha256: null });
    expect(php(`echo var_export(Orchly\\Updates\\Updater::verify_download(false, 'https://downloads.wordpress.org/plugin/hello-dolly.zip'), true);`)).toBe('false');
    php(`delete_transient('orchly_update_info');`);
  });

  it('offers a newer version with its package and details', async () => {
    await mockConfig({ version: '99.0.0' });
    expect(offered()).toBe('99.0.0');
    const details = php(`$i = Orchly\\Updates\\Updater::info(false, 'plugin_information', (object) array('slug' => 'orchly')); echo $i ? $i->version : 'none';`);
    expect(details).toBe('99.0.0');
    await mockConfig({ version: php(`echo ORCHLY_VERSION;`) });
    php(`delete_transient('orchly_update_info'); delete_site_transient('update_plugins');`);
  });
});
