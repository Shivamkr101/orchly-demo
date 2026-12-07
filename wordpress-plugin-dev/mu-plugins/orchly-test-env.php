<?php
/**
 * Test stack only. Lives outside wordpress-plugin/, so it never ships.
 *
 * @package Orchly
 */

defined( 'ABSPATH' ) || exit;

// The mock Orchly server runs on the Docker host, which WordPress's safe HTTP API treats as internal.
add_filter(
	'http_request_host_is_external',
	static function ( $external, $host ) {
		return 'host.docker.internal' === $host ? true : $external;
	},
	10,
	2
);

add_filter(
	'http_allowed_safe_ports',
	static function ( $ports ) {
		if ( defined( 'ORCHLY_TEST_MOCK_PORT' ) ) {
			$ports[] = (int) ORCHLY_TEST_MOCK_PORT;
		}
		return $ports;
	}
);

// How many database queries the Orchly plugin ran for this page, for the performance budget test.
add_action(
	'wp_footer',
	static function () {
		global $wpdb;
		if ( ! defined( 'SAVEQUERIES' ) || ! SAVEQUERIES || empty( $wpdb->queries ) ) {
			return;
		}
		$ours = 0;
		foreach ( $wpdb->queries as $query ) {
			if ( isset( $query[2] ) && false !== stripos( (string) $query[2], 'orchly' ) ) {
				++$ours;
			}
		}
		echo "\n<!-- orchly-test-queries: " . (int) $ours . " -->\n";
	},
	PHP_INT_MAX
);
