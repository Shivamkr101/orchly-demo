<?php
/**
 * Database named locks.
 *
 * A transient check-then-set lets two PHP workers both see "free" and both proceed. MySQL's GET_LOCK is
 * held by one connection at a time, across every server sharing the database, and is released when the
 * connection ends even if PHP dies mid-request.
 *
 * @package Orchly
 */

namespace Orchly\Support;

defined( 'ABSPATH' ) || exit;

/**
 * Named locks.
 */
final class Lock {

	/**
	 * Take a lock.
	 *
	 * @param string $name Lock name, unique within the plugin.
	 * @param int    $wait Seconds to wait for it.
	 * @return bool Whether it was taken. True when the database cannot do named locks, so such a host
	 *              loses only the protection, never the feature.
	 */
	public static function acquire( string $name, int $wait = 0 ): bool {
		global $wpdb;
		$suppress = $wpdb->suppress_errors( true );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$result = $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', self::name( $name ), $wait ) );
		$wpdb->suppress_errors( $suppress );
		return null === $result || '1' === (string) $result;
	}

	/**
	 * Release a lock taken with acquire().
	 *
	 * @param string $name Lock name.
	 */
	public static function release( string $name ): void {
		global $wpdb;
		$suppress = $wpdb->suppress_errors( true );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', self::name( $name ) ) );
		$wpdb->suppress_errors( $suppress );
	}

	/**
	 * Locks are server-wide, so the database name and table prefix keep sites on one server apart.
	 *
	 * @param string $name Lock name.
	 */
	private static function name( string $name ): string {
		global $wpdb;
		return 'orchly_' . substr( md5( DB_NAME . '|' . $wpdb->prefix . '|' . $name ), 0, 32 );
	}
}
