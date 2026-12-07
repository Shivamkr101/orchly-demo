<?php
/**
 * Small helpers shared by every part of the plugin.
 *
 * @package Orchly
 */

namespace Orchly\Support;

defined( 'ABSPATH' ) || exit;

/**
 * Stateless helpers.
 */
final class Util {

	/**
	 * A WP_Error carrying an HTTP status, the shape the REST API expects.
	 *
	 * Messages are English on purpose: they are read in Orchly, not in the WordPress admin.
	 *
	 * @param string $code    Machine-readable code, always prefixed `orchly_`.
	 * @param string $message Sentence a person can act on.
	 * @param int    $status  HTTP status.
	 */
	public static function error( string $code, string $message, int $status = 400 ): \WP_Error {
		return new \WP_Error( $code, $message, array( 'status' => $status ) );
	}

	/**
	 * Host without a leading `www.`, lowercased, so `www.example.com` and `example.com` compare equal.
	 *
	 * @param string $host Host name.
	 */
	public static function bare_host( string $host ): string {
		$host = strtolower( $host );
		return 0 === strpos( $host, 'www.' ) ? substr( $host, 4 ) : $host;
	}

	/**
	 * This site's host, bare.
	 */
	public static function home_host(): string {
		return self::bare_host( (string) wp_parse_url( home_url( '/' ), PHP_URL_HOST ) );
	}

	/**
	 * Scheme, host and port visitors reach the site on. No path.
	 */
	public static function origin(): string {
		$home   = wp_parse_url( home_url( '/' ) );
		$home   = is_array( $home ) ? $home : array();
		$scheme = is_ssl() ? 'https' : ( isset( $home['scheme'] ) ? $home['scheme'] : 'http' );
		return $scheme . '://' . ( isset( $home['host'] ) ? $home['host'] : '' ) . ( isset( $home['port'] ) ? ':' . $home['port'] : '' );
	}

	/**
	 * Current time in UTC as a MySQL datetime.
	 */
	public static function now(): string {
		return current_time( 'mysql', true );
	}

	/**
	 * A MySQL UTC datetime as ISO 8601, or null for an empty one.
	 *
	 * @param string|null $mysql_utc Datetime.
	 */
	public static function iso( ?string $mysql_utc ): ?string {
		if ( null === $mysql_utc || '' === $mysql_utc || '0000-00-00 00:00:00' === $mysql_utc ) {
			return null;
		}
		$time = strtotime( $mysql_utc . ' UTC' );
		return false === $time ? null : gmdate( 'Y-m-d\TH:i:s\Z', $time );
	}

	/**
	 * Deep equality of two JSON-shaped values.
	 *
	 * @param mixed $a First value.
	 * @param mixed $b Second value.
	 */
	public static function same( $a, $b ): bool {
		return wp_json_encode( $a ) === wp_json_encode( $b );
	}

	/**
	 * Text cut to a length in characters, multibyte-safe.
	 *
	 * @param string $text Text.
	 * @param int    $max  Characters.
	 */
	public static function truncate( string $text, int $max ): string {
		return function_exists( 'mb_substr' ) ? mb_substr( $text, 0, $max ) : substr( $text, 0, $max );
	}
}
