<?php
/**
 * Tables, upgrades, scheduled jobs, and multisite housekeeping.
 *
 * WordPress never runs an activation hook when a plugin is updated by upload or by the updater, so the
 * schema is checked on every load and installed when the stored revision differs. Options live per
 * site, so on a network every site installs its own tables the first time it loads.
 *
 * @package Orchly
 */

namespace Orchly;

use Orchly\Redirects\Redirects;

defined( 'ABSPATH' ) || exit;

/**
 * Install and upgrade.
 */
final class Installer {

	/** Schema revision. Bump when a table changes. */
	const SCHEMA = '2';

	const DB_VERSION = 'orchly_db_version';

	/** Daily job: handshake, change log retention, nonce and queue pruning. */
	const CRON = 'orchly_daily_sync';

	const TABLES = array( 'orchly_changes', 'orchly_redirects', 'orchly_events' );

	/**
	 * Hooks that must exist on every request.
	 */
	public static function init(): void {
		add_action( self::CRON, array( __CLASS__, 'daily' ) );
		add_filter( 'wpmu_drop_tables', array( __CLASS__, 'drop_site_tables' ), 10, 2 );
	}

	/**
	 * The daily job.
	 */
	public static function daily(): void {
		Api\Client::daily();
		Changes\ChangeLog::prune();
		Support\Signature::prune_nonces();
		Tracking\Queue::prune();
	}

	/**
	 * Activation.
	 *
	 * @param bool $network_wide Activated across a multisite network.
	 */
	public static function activate( $network_wide = false ): void {
		if ( is_multisite() && $network_wide ) {
			foreach ( get_sites(
				array(
					'fields' => 'ids',
					'number' => 0,
				)
			) as $blog_id ) {
				switch_to_blog( (int) $blog_id );
				self::install();
				restore_current_blog();
			}
			return;
		}
		self::install();
	}

	/**
	 * Deactivation. Data stays until the plugin is deleted.
	 */
	public static function deactivate(): void {
		wp_clear_scheduled_hook( self::CRON );
		wp_clear_scheduled_hook( Tracking\Queue::CRON );
	}

	/**
	 * Install when the schema is out of date, and keep the daily job scheduled.
	 */
	public static function maybe_upgrade(): void {
		if ( get_option( self::DB_VERSION ) !== self::SCHEMA ) {
			self::install();
		}
		if ( ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', self::CRON );
		}
	}

	/**
	 * Create or update tables. dbDelta only ever adds, so running it again is safe.
	 */
	public static function install(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$charset = $wpdb->get_charset_collate();

		dbDelta(
			"CREATE TABLE {$wpdb->prefix}orchly_changes (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				created_at DATETIME NOT NULL,
				kind VARCHAR(20) NOT NULL,
				target_type VARCHAR(10) NOT NULL,
				target_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
				target_key VARCHAR(191) NOT NULL DEFAULT '',
				field VARCHAR(60) NOT NULL,
				before_value LONGTEXT NULL,
				after_value LONGTEXT NULL,
				via VARCHAR(20) NOT NULL DEFAULT '',
				source VARCHAR(191) NOT NULL DEFAULT '',
				actor VARCHAR(20) NOT NULL DEFAULT 'orchly',
				status VARCHAR(12) NOT NULL DEFAULT 'applied',
				reverted_at DATETIME NULL,
				PRIMARY KEY  (id),
				KEY target (target_type, target_id),
				KEY created_at (created_at),
				KEY source (source)
			) $charset;"
		);

		dbDelta(
			"CREATE TABLE {$wpdb->prefix}orchly_redirects (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				source_hash CHAR(32) NOT NULL,
				source TEXT NOT NULL,
				target TEXT NOT NULL,
				status SMALLINT UNSIGNED NOT NULL DEFAULT 301,
				match_type VARCHAR(10) NOT NULL DEFAULT 'exact',
				hits BIGINT UNSIGNED NOT NULL DEFAULT 0,
				last_hit_at DATETIME NULL,
				created_at DATETIME NOT NULL,
				updated_at DATETIME NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY source_hash (source_hash),
				KEY match_type (match_type)
			) $charset;"
		);

		dbDelta(
			"CREATE TABLE {$wpdb->prefix}orchly_events (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				created_at DATETIME NOT NULL,
				attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
				payload TEXT NOT NULL,
				PRIMARY KEY  (id),
				KEY created_at (created_at)
			) $charset;"
		);

		self::migrate_from_v3();

		update_option( self::DB_VERSION, self::SCHEMA );
		Redirects::refresh_counts();

		// A key carried over from an older build has never been handshaken. Do it on the next admin load.
		if ( Settings::has_key() ) {
			set_transient( 'orchly_handshake_due', 1, DAY_IN_SECONDS );
		}
	}

	/**
	 * Drop this plugin's tables when a site is deleted from a network.
	 *
	 * @param string[] $tables  Tables WordPress will drop.
	 * @param int      $blog_id Site being deleted.
	 * @return string[]
	 */
	public static function drop_site_tables( $tables, $blog_id ): array {
		global $wpdb;
		$tables = is_array( $tables ) ? $tables : array();
		foreach ( self::TABLES as $table ) {
			$tables[] = $wpdb->get_blog_prefix( (int) $blog_id ) . $table;
		}
		return $tables;
	}

	/**
	 * 3.x stored a workspace id the user had to find and paste, a fix log nobody could read, and per-field
	 * post meta echoed straight into wp_head. None of it was ever usable, so it is removed, not migrated.
	 */
	private static function migrate_from_v3(): void {
		global $wpdb;

		delete_option( 'orchly_workspace_id' );
		delete_option( 'orchly_version' );
		delete_option( 'orchly_debug_logging' );

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.DirectDatabaseQuery.SchemaChange
		$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}orchly_fix_logs" );

		$legacy       = array(
			'_orchly_title',
			'_orchly_meta_description',
			'_orchly_canonical',
			'_orchly_robots',
			'_orchly_og_title',
			'_orchly_og_description',
			'_orchly_og_image',
			'_orchly_twitter_card',
			'_orchly_twitter_title',
			'_orchly_twitter_description',
			'_orchly_twitter_image',
			'_orchly_schema',
		);
		$placeholders = implode( ',', array_fill( 0, count( $legacy ), '%s' ) );
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE meta_key IN ($placeholders)", $legacy ) );
	}
}
