<?php
/**
 * Advanced Custom Fields.
 *
 * Plain `meta` writes a raw post meta row, which ACF does not recognise as a field value: ACF also
 * stores a reference to the field definition, and formats and validates by field type. Values sent as
 * `acf` go through ACF's own API instead, by field name or field key, and are snapshotted for undo like
 * any other field.
 *
 * @package Orchly
 */

namespace Orchly\Content;

use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * ACF field reads and writes.
 */
final class Acf {

	/**
	 * Whether ACF (free or Pro) is active.
	 */
	public static function active(): bool {
		return function_exists( 'acf_get_field' ) && function_exists( 'update_field' ) && function_exists( 'get_field' );
	}

	/**
	 * ACF's version when active, otherwise null.
	 */
	public static function version(): ?string {
		if ( ! self::active() ) {
			return null;
		}
		return defined( 'ACF_VERSION' ) ? (string) constant( 'ACF_VERSION' ) : '';
	}

	/**
	 * Validate `acf` input: every selector must be a field ACF knows.
	 *
	 * @param mixed $values Field name or key => value.
	 * @return array<string, mixed>|\WP_Error Field key => value.
	 */
	public static function prepare( $values ) {
		if ( ! self::active() ) {
			return Util::error( 'orchly_acf_unavailable', 'Advanced Custom Fields is not active on this site.' );
		}
		if ( ! is_array( $values ) ) {
			return Util::error( 'orchly_invalid_value', 'acf must be an object of field names or keys to values.' );
		}
		$out = array();
		foreach ( $values as $selector => $value ) {
			$selector = (string) $selector;
			if ( ! preg_match( '/^[A-Za-z0-9_\-]{1,191}$/', $selector ) ) {
				return Util::error( 'orchly_unknown_acf_field', sprintf( '"%s" is not a valid Advanced Custom Fields field name.', $selector ) );
			}
			$field = acf_get_field( $selector );
			if ( ! is_array( $field ) || empty( $field['key'] ) ) {
				return Util::error( 'orchly_unknown_acf_field', sprintf( 'There is no Advanced Custom Fields field named "%s".', $selector ) );
			}
			if ( is_object( $value ) ) {
				return Util::error( 'orchly_invalid_value', sprintf( 'The field "%s" has an unsupported value.', $selector ) );
			}
			$out[ (string) $field['key'] ] = $value;
		}
		return $out;
	}

	/**
	 * Write fields. Null deletes a value.
	 *
	 * @param int                  $post_id Post ID.
	 * @param array<string, mixed> $fields  Field key => value.
	 */
	public static function apply( int $post_id, array $fields ): void {
		foreach ( $fields as $key => $value ) {
			if ( null === $value && function_exists( 'delete_field' ) ) {
				delete_field( $key, $post_id );
			} else {
				update_field( $key, $value, $post_id );
			}
		}
	}

	/**
	 * A field's stored value, unformatted, for snapshots.
	 *
	 * @param int    $post_id Post ID.
	 * @param string $key     Field key.
	 * @return mixed
	 */
	public static function value( int $post_id, string $key ) {
		if ( ! self::active() ) {
			return null;
		}
		return get_field( $key, $post_id, false );
	}

	/**
	 * Every ACF value on a post, by field name, unformatted.
	 *
	 * @param int $post_id Post ID.
	 * @return array<string, mixed>
	 */
	public static function values( int $post_id ): array {
		if ( ! function_exists( 'get_field_objects' ) ) {
			return array();
		}
		$objects = get_field_objects( $post_id, false );
		$out     = array();
		foreach ( is_array( $objects ) ? $objects : array() as $name => $field ) {
			$out[ (string) $name ] = is_array( $field ) && array_key_exists( 'value', $field ) ? $field['value'] : null;
		}
		return $out;
	}
}
