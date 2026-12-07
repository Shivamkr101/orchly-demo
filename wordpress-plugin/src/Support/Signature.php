<?php
/**
 * Request signing between Orchly and WordPress, in both directions.
 *
 * The connection key never travels on the wire. Every request carries a timestamp, a single-use nonce
 * and an HMAC-SHA256 over what the request does, so a captured request can be neither replayed (the
 * nonce is remembered for the ten-minute window) nor altered (method, route, query and body are signed).
 *
 * The TypeScript side is `src/lib/wordpress/signature.ts` in Orchly. Both must build identical strings;
 * a shared test vector pins them together.
 *
 *   string to sign = timestamp \n nonce \n METHOD \n canonical path \n hex(sha256(body))
 *   signature      = "v1=" hex(HMAC-SHA256(key, string to sign))
 *   canonical path = route, then "?" and the query pairs, each part RFC 3986 encoded as name=value,
 *                    sorted as strings, joined with "&" (no "?" without a query; rest_route excluded)
 *
 * @package Orchly
 */

namespace Orchly\Support;

defined( 'ABSPATH' ) || exit;

/**
 * HMAC request signatures with replay protection.
 */
final class Signature {

	const VERSION = 'v1';

	/** Seconds a request stays valid either side of now. */
	const MAX_SKEW = 300;

	const NONCE_PREFIX = '_orchly_nonce_';

	/**
	 * Public identifier of a key: says which connection signed a request without revealing the key.
	 *
	 * @param string $key Connection key.
	 */
	public static function key_id( string $key ): string {
		return substr( hash( 'sha256', $key ), 0, 16 );
	}

	/**
	 * The route plus its sorted query.
	 *
	 * @param string               $path  Route or URL path.
	 * @param array<string, mixed> $query Query parameters.
	 * @return string|null Null when a parameter is not a scalar, which a signed request never sends.
	 */
	public static function canonical_path( string $path, array $query ): ?string {
		$pairs = array();
		foreach ( $query as $name => $value ) {
			$name = (string) $name;
			if ( 'rest_route' === $name || null === $value || '' === $value ) {
				continue;
			}
			if ( ! is_scalar( $value ) ) {
				return null;
			}
			$pairs[] = rawurlencode( $name ) . '=' . rawurlencode( (string) $value );
		}
		sort( $pairs, SORT_STRING );
		return $pairs ? $path . '?' . implode( '&', $pairs ) : $path;
	}

	/**
	 * The signature for a request.
	 *
	 * @param string $key       Connection key.
	 * @param string $timestamp Unix seconds.
	 * @param string $nonce     Random, single use.
	 * @param string $method    HTTP method.
	 * @param string $canonical From canonical_path().
	 * @param string $body      Raw body.
	 */
	public static function sign( string $key, string $timestamp, string $nonce, string $method, string $canonical, string $body ): string {
		$string = implode( "\n", array( $timestamp, $nonce, strtoupper( $method ), $canonical, hash( 'sha256', $body ) ) );
		return self::VERSION . '=' . hash_hmac( 'sha256', $string, $key );
	}

	/**
	 * Headers that sign an outgoing request to Orchly.
	 *
	 * @param string               $key    Connection key.
	 * @param string               $method HTTP method.
	 * @param string               $path   URL path on Orchly.
	 * @param array<string, mixed> $query  Query parameters.
	 * @param string               $body   Raw body.
	 * @return array<string, string>
	 */
	public static function headers( string $key, string $method, string $path, array $query, string $body ): array {
		$timestamp = (string) time();
		$nonce     = bin2hex( random_bytes( 16 ) );
		return array(
			'X-Orchly-Timestamp' => $timestamp,
			'X-Orchly-Nonce'     => $nonce,
			'X-Orchly-Signature' => self::sign( $key, $timestamp, $nonce, $method, (string) self::canonical_path( $path, $query ), $body ),
			'X-Orchly-Key-Id'    => self::key_id( $key ),
		);
	}

	/**
	 * Check a signed request from Orchly.
	 *
	 * The nonce is only remembered once the signature is valid, so unauthenticated traffic cannot fill
	 * the nonce store.
	 *
	 * @param string               $key       Connection key saved in WordPress.
	 * @param string               $timestamp X-Orchly-Timestamp.
	 * @param string               $nonce     X-Orchly-Nonce.
	 * @param string               $signature X-Orchly-Signature.
	 * @param string               $method    HTTP method.
	 * @param string               $path      REST route.
	 * @param array<string, mixed> $query     Query parameters.
	 * @param string               $body      Raw body.
	 * @return true|\WP_Error
	 */
	public static function verify( string $key, string $timestamp, string $nonce, string $signature, string $method, string $path, array $query, string $body ) {
		if ( '' === $timestamp || '' === $nonce || '' === $signature ) {
			return Util::error( 'orchly_unsigned', 'This request is not signed. Something between Orchly and WordPress may be removing X-Orchly headers.', 401 );
		}
		if ( ! ctype_digit( $timestamp ) || strlen( $nonce ) < 16 || strlen( $nonce ) > 128 ) {
			return Util::error( 'orchly_unauthorized', 'The request signature is malformed.', 401 );
		}
		if ( abs( time() - (int) $timestamp ) > self::MAX_SKEW ) {
			return Util::error( 'orchly_signature_expired', 'The request is more than five minutes old, or the clock on this server is wrong. Check the server time.', 401 );
		}
		$canonical = self::canonical_path( $path, $query );
		if ( null === $canonical || ! hash_equals( self::sign( $key, $timestamp, $nonce, $method, $canonical, $body ), $signature ) ) {
			return Util::error( 'orchly_unauthorized', 'The request signature does not match the key saved in WordPress.', 401 );
		}
		if ( ! self::claim_nonce( $nonce ) ) {
			return Util::error( 'orchly_replayed', 'This exact request was already received once.', 401 );
		}
		return true;
	}

	/**
	 * Remember a nonce. False when it was seen before.
	 *
	 * @param string $nonce Nonce.
	 */
	private static function claim_nonce( string $nonce ): bool {
		$name = self::NONCE_PREFIX . hash( 'sha256', $nonce );
		if ( wp_using_ext_object_cache() ) {
			return (bool) wp_cache_add( $name, 1, 'orchly_nonces', 2 * self::MAX_SKEW );
		}
		global $wpdb;
		// INSERT IGNORE on the unique option_name is atomic: a replay racing the original inserts nothing.
		// add_option() reads first and writes second, so two copies could both pass it.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$inserted = $wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')", $name, (string) time() ) );
		return 1 === $inserted;
	}

	/**
	 * Forget nonces older than the window. Runs daily.
	 */
	public static function prune_nonces(): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s AND CAST(option_value AS UNSIGNED) < %d", $wpdb->esc_like( self::NONCE_PREFIX ) . '%', time() - 2 * self::MAX_SKEW ) );
	}
}
