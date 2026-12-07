<?php
/**
 * Redirect rules, exact (`/old-page`) or prefix (`/old-blog/*`).
 *
 * @package Orchly
 */

namespace Orchly\Changes\Handlers;

use Orchly\Changes\Changes;
use Orchly\Changes\Handler;
use Orchly\Redirects\Redirects;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Redirect changes.
 */
final class Redirect implements Handler {

	/**
	 * Fields.
	 *
	 * @return string[]
	 */
	public function fields(): array {
		return array( 'redirect' );
	}

	/**
	 * Kinds.
	 *
	 * @return string[]
	 */
	public function kinds(): array {
		return array( 'redirect' );
	}

	/**
	 * Permission.
	 */
	public function scope(): string {
		return 'redirects';
	}

	/**
	 * Apply. `{field: "redirect", key: "/old", value: {to, status} | null}`.
	 *
	 * @param array<string, mixed> $change  Change.
	 * @param bool                 $dry_run Dry run.
	 * @return array<string, mixed>|\WP_Error
	 */
	public function apply( array $change, bool $dry_run ) {
		$from = Redirects::parse_source( isset( $change['key'] ) && is_scalar( $change['key'] ) ? (string) $change['key'] : '' );
		if ( is_wp_error( $from ) ) {
			return $from;
		}
		$before = Redirects::rule( $from );
		$value  = array_key_exists( 'value', $change ) ? $change['value'] : null;

		if ( null === $value ) {
			$after = null;
			if ( ! $dry_run ) {
				Redirects::delete( $from );
			}
		} else {
			if ( ! is_array( $value ) ) {
				return Util::error( 'orchly_invalid_value', 'A redirect value must be {"to": "...", "status": 301}, or null to remove it.' );
			}
			$after = Redirects::validate(
				$from,
				isset( $value['to'] ) && is_scalar( $value['to'] ) ? (string) $value['to'] : '',
				isset( $value['status'] ) ? (int) $value['status'] : 301
			);
			if ( is_wp_error( $after ) ) {
				return $after;
			}
			if ( ! $dry_run ) {
				$stored = Redirects::put( $from, $after['target'], $after['status'] );
				if ( is_wp_error( $stored ) ) {
					return $stored;
				}
			}
		}

		return array(
			'kind'        => 'redirect',
			'target_type' => 'site',
			'target_key'  => $from,
			'field'       => 'redirect',
			'before'      => $before,
			'after'       => $after,
			'via'         => 'orchly',
			'target'      => array(
				'site' => true,
				'key'  => $from,
			),
		);
	}

	/**
	 * Undo.
	 *
	 * @param array<string, mixed> $row   Change log row.
	 * @param bool                 $force Force.
	 * @return true|\WP_Error
	 */
	public function revert( array $row, bool $force ) {
		$source  = (string) $row['target_key'];
		$current = Redirects::rule( $source );
		if ( ! $force && ! Util::same( self::shape( $current ), self::shape( $row['after'] ) ) ) {
			return Changes::conflict();
		}
		$before = $row['before'];
		if ( ! is_array( $before ) ) {
			Redirects::delete( $source );
			return true;
		}
		$restored = Redirects::put( $source, (string) $before['target'], (int) $before['status'] );
		return is_wp_error( $restored ) ? $restored : true;
	}

	/**
	 * Rules compare on target and status only.
	 *
	 * @param mixed $rule Rule.
	 * @return array{target: string, status: int}|null
	 */
	private static function shape( $rule ): ?array {
		return is_array( $rule ) && isset( $rule['target'], $rule['status'] ) ? array(
			'target' => (string) $rule['target'],
			'status' => (int) $rule['status'],
		) : null;
	}
}
