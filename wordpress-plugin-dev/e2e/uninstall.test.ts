import { afterAll, describe, expect, it } from 'vitest';
import { api, connect, php, unique, wp } from './helpers';

describe('uninstall', () => {
  afterAll(async () => {
    wp('plugin', 'activate', 'orchly');
    await connect();
  });

  it('removes every table, option, nonce, transient, meta row and scheduled event, and leaves the source folder', async () => {
    await connect();
    await api('POST', 'content', { type: 'post', title: 'Before uninstall', content: '<p>x</p>', seo: { title: 'Kept until uninstall' }, source_id: unique('uninstall') });
    php(
      `Orchly\\Tracking\\Queue::push(array('url' => home_url('/'), 'userAgent' => 'GPTBot'));
       Orchly\\Tracking\\Queue::schedule(3600);
       set_transient('orchly_notice_1', array('type' => 'success', 'message' => 'x'), 60);`,
    );

    wp('plugin', 'deactivate', 'orchly');
    const out = php(`
      global $wpdb;
      define('WP_UNINSTALL_PLUGIN', 'orchly/orchly.php');
      include WP_PLUGIN_DIR . '/orchly/uninstall.php';
      $tables = $wpdb->get_col("SHOW TABLES LIKE '{$wpdb->prefix}orchly%'");
      $meta = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->postmeta} WHERE meta_key LIKE '\\\\_orchly\\\\_%'");
      $options = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->options} WHERE option_name LIKE '%orchly%'");
      $cron = (bool) wp_next_scheduled('orchly_daily_sync') || (bool) wp_next_scheduled('orchly_flush_events');
      echo wp_json_encode(array('tables' => $tables, 'meta' => $meta, 'options' => $options, 'cron' => $cron, 'source' => file_exists(WP_PLUGIN_DIR . '/orchly/orchly.php')));
    `);
    expect(JSON.parse(out)).toEqual({ tables: [], meta: 0, options: 0, cron: false, source: true });
  });
});
