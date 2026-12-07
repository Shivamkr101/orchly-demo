<?php
/**
 * Remove everything Orchly stored when the plugin is deleted (not when it is deactivated).
 *
 * SEO values Orchly set stop showing the moment the plugin is deactivated, since they are printed by the
 * plugin. Deleting it removes them for good, along with the change log, redirect rules, queued visits,
 * the encrypted key, and every option and transient.
 *
 * @package Orchly
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

/**
 * Clean one site.
 */
function orchly_uninstall_site(): void {
	global $wpdb;

	wp_clear_scheduled_hook( 'orchly_daily_sync' );
	wp_clear_scheduled_hook( 'orchly_flush_events' );

	// phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	foreach ( array( 'orchly_changes', 'orchly_redirects', 'orchly_events' ) as $orchly_table ) {
		$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}{$orchly_table}" );
	}
	$wpdb->query( "DELETE FROM {$wpdb->postmeta} WHERE meta_key IN ('_orchly_seo', '_orchly_source_id', '_orchly_source_url')" );
	// Options, request nonces (_orchly_nonce_*), and transients, including per-visitor and per-user ones.
	$wpdb->query(
		"DELETE FROM {$wpdb->options}
		WHERE option_name LIKE 'orchly\\_%'
			OR option_name LIKE '\\_orchly\\_%'
			OR option_name LIKE '\\_transient\\_orchly\\_%'
			OR option_name LIKE '\\_transient\\_timeout\\_orchly\\_%'"
	);
	// phpcs:enable

	wp_cache_delete( 'alloptions', 'options' );
	wp_cache_delete( 'notoptions', 'options' );
}

if ( is_multisite() ) {
	foreach ( get_sites(
		array(
			'fields' => 'ids',
			'number' => 0,
		)
	) as $orchly_blog_id ) {
		switch_to_blog( (int) $orchly_blog_id );
		orchly_uninstall_site();
		restore_current_blog();
	}
} else {
	orchly_uninstall_site();
}
