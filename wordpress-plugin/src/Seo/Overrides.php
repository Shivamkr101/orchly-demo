<?php
/**
 * Storage and validation of the SEO values Orchly sets on a post.
 *
 * @package Orchly
 */

namespace Orchly\Seo;

use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * SEO overrides in post meta.
 */
final class Overrides {

	const META = '_orchly_seo';

	const FIELDS = array( 'title', 'description', 'canonical', 'robots', 'og_title', 'og_description', 'og_image', 'schema' );

	const ROBOTS_ORDER = array( 'index', 'noindex', 'follow', 'nofollow', 'noarchive', 'nosnippet', 'noimageindex', 'notranslate', 'max-snippet', 'max-image-preview', 'max-video-preview' );

	/**
	 * Every override set on a post.
	 *
	 * @param int $post_id Post ID.
	 * @return array<string, mixed> Field => value, only fields that are set.
	 */
	public static function all( int $post_id ): array {
		$meta = get_post_meta( $post_id, self::META, true );
		return is_array( $meta ) ? array_intersect_key( $meta, array_flip( self::FIELDS ) ) : array();
	}

	/**
	 * One override.
	 *
	 * @param int    $post_id Post ID.
	 * @param string $field   Field.
	 * @return mixed|null
	 */
	public static function get( int $post_id, string $field ) {
		$all = self::all( $post_id );
		return isset( $all[ $field ] ) ? $all[ $field ] : null;
	}

	/**
	 * Set or remove an override.
	 *
	 * @param int        $post_id Post ID.
	 * @param string     $field   One of FIELDS.
	 * @param mixed|null $value   Sanitized value, or null to remove the override.
	 */
	public static function set( int $post_id, string $field, $value ): void {
		$meta = self::all( $post_id );
		if ( null === $value ) {
			unset( $meta[ $field ] );
		} else {
			$meta[ $field ] = $value;
		}
		if ( empty( $meta ) ) {
			delete_post_meta( $post_id, self::META );
			return;
		}
		// update_post_meta unslashes, which would corrupt escaped characters inside schema JSON.
		update_post_meta( $post_id, self::META, wp_slash( $meta ) );
	}

	/**
	 * Validate and normalize a value before it is stored.
	 *
	 * @param string $field One of FIELDS.
	 * @param mixed  $value Incoming value. Null clears the override.
	 * @return mixed|\WP_Error
	 */
	public static function sanitize( string $field, $value ) {
		if ( null === $value ) {
			return null;
		}
		switch ( $field ) {
			case 'title':
			case 'og_title':
				return self::clean_text( $field, $value, 300 );
			case 'description':
			case 'og_description':
				return self::clean_text( $field, $value, 1000 );
			case 'canonical':
			case 'og_image':
				return self::clean_url( $field, $value );
			case 'robots':
				return self::clean_robots( $value );
			case 'schema':
				return self::clean_schema( $value );
		}
		return Util::error( 'orchly_unknown_field', sprintf( 'Unknown SEO field "%s".', $field ) );
	}

	/**
	 * Plain text, whitespace collapsed.
	 *
	 * @param string $field Field.
	 * @param mixed  $value Value.
	 * @param int    $max   Characters.
	 * @return string|\WP_Error
	 */
	private static function clean_text( string $field, $value, int $max ) {
		if ( ! is_string( $value ) ) {
			return Util::error( 'orchly_invalid_value', sprintf( '%s must be text.', $field ) );
		}
		$text = trim( (string) preg_replace( '/\s+/u', ' ', wp_strip_all_tags( $value ) ) );
		if ( '' === $text ) {
			return Util::error( 'orchly_invalid_value', sprintf( '%s cannot be empty. Send null to remove it.', $field ) );
		}
		return Util::truncate( $text, $max );
	}

	/**
	 * Absolute http(s) URL.
	 *
	 * @param string $field Field.
	 * @param mixed  $value Value.
	 * @return string|\WP_Error
	 */
	private static function clean_url( string $field, $value ) {
		$url = is_string( $value ) ? trim( $value ) : '';
		if ( '' === $url || ! filter_var( $url, FILTER_VALIDATE_URL ) || ! preg_match( '#^https?://#i', $url ) ) {
			return Util::error( 'orchly_invalid_value', sprintf( '%s must be an absolute http or https URL.', $field ) );
		}
		return esc_url_raw( $url );
	}

	/**
	 * Accepts `"noindex, follow"` or a list of directives. Stored as one canonical string.
	 *
	 * @param mixed $value Robots directives.
	 * @return string|\WP_Error
	 */
	private static function clean_robots( $value ) {
		if ( is_array( $value ) ) {
			$value = implode( ',', array_map( 'strval', array_filter( $value, 'is_scalar' ) ) );
		}
		if ( ! is_string( $value ) ) {
			return Util::error( 'orchly_invalid_value', 'robots must be a comma-separated list of directives.' );
		}
		$map    = array();
		$tokens = preg_split( '/\s*,\s*/', strtolower( trim( $value ) ) );
		foreach ( is_array( $tokens ) ? $tokens : array() as $token ) {
			if ( '' === $token ) {
				continue;
			}
			if ( 'none' === $token ) {
				$map['noindex']  = true;
				$map['nofollow'] = true;
			} elseif ( in_array( $token, array( 'index', 'noindex', 'follow', 'nofollow', 'noarchive', 'nosnippet', 'noimageindex', 'notranslate' ), true ) ) {
				$map[ $token ] = true;
			} elseif ( preg_match( '/^(max-snippet|max-video-preview):(-?\d+)$/', $token, $m ) ) {
				$map[ $m[1] ] = $m[2];
			} elseif ( preg_match( '/^max-image-preview:(none|standard|large)$/', $token, $m ) ) {
				$map['max-image-preview'] = $m[1];
			} else {
				return Util::error( 'orchly_invalid_value', sprintf( 'Unknown robots directive "%s".', $token ) );
			}
		}
		if ( ( isset( $map['index'] ) && isset( $map['noindex'] ) ) || ( isset( $map['follow'] ) && isset( $map['nofollow'] ) ) ) {
			return Util::error( 'orchly_invalid_value', 'robots cannot say both index and noindex, or both follow and nofollow.' );
		}
		if ( empty( $map ) ) {
			return Util::error( 'orchly_invalid_value', 'robots cannot be empty. Send null to remove it.' );
		}
		return self::robots_string( $map );
	}

	/**
	 * JSON-LD.
	 *
	 * @param mixed $value `{mode, json}`, a JSON-LD object or array, or a JSON string of one.
	 * @return array{mode: string, json: string}|\WP_Error
	 */
	private static function clean_schema( $value ) {
		$mode = 'append';
		if ( is_array( $value ) && array_key_exists( 'json', $value ) ) {
			$mode  = isset( $value['mode'] ) && 'replace' === $value['mode'] ? 'replace' : 'append';
			$value = $value['json'];
		}
		if ( is_string( $value ) ) {
			$value = json_decode( $value, true );
		}
		if ( ! is_array( $value ) || empty( $value ) ) {
			return Util::error( 'orchly_invalid_value', 'schema must be a JSON-LD object or array.' );
		}
		$json = wp_json_encode( $value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
		if ( false === $json || strlen( $json ) > 200000 ) {
			return Util::error( 'orchly_invalid_value', 'schema is not valid JSON, or is larger than 200 KB.' );
		}
		return array(
			'mode' => $mode,
			'json' => $json,
		);
	}

	/**
	 * Parse a stored robots string.
	 *
	 * @param string $robots Stored robots string.
	 * @return array<string, true|string> Directive => true, or => value for `max-*`.
	 */
	public static function robots_map( string $robots ): array {
		$map    = array();
		$tokens = preg_split( '/\s*,\s*/', $robots );
		foreach ( is_array( $tokens ) ? $tokens : array() as $token ) {
			if ( '' === $token ) {
				continue;
			}
			$pair            = explode( ':', $token, 2 );
			$map[ $pair[0] ] = isset( $pair[1] ) ? $pair[1] : true;
		}
		return $map;
	}

	/**
	 * Robots directives in canonical order.
	 *
	 * @param array<string, true|string> $map Directives.
	 */
	private static function robots_string( array $map ): string {
		$parts = array();
		foreach ( self::ROBOTS_ORDER as $key ) {
			if ( isset( $map[ $key ] ) ) {
				$parts[] = true === $map[ $key ] ? $key : $key . ':' . $map[ $key ];
			}
		}
		return implode( ', ', $parts );
	}
}
