<?php
/**
 * Applying and undoing changes: the part every kind of change shares.
 *
 * @package Orchly
 */

namespace Orchly\Changes;

use Orchly\Plugin;
use Orchly\Settings;
use Orchly\Support\Lock;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Change service.
 */
final class Changes {

	const MAX_BATCH = 500;

	/**
	 * Apply changes one by one. A change that fails does not stop the ones after it.
	 *
	 * A request id makes the batch idempotent: the same approval resent (a reload, a retry, two tabs)
	 * finds its own rows and writes nothing. Without it the second write would record the first write's
	 * result as its "before", and undo would stop at the wrong value.
	 *
	 * @param array<int, mixed> $changes    Changes.
	 * @param bool              $dry_run    Validate and report before and after without writing.
	 * @param string            $source     Orchly's reference for the batch, stored on each row.
	 * @param string            $actor      `orchly`, or `admin` from the WordPress screen.
	 * @param string            $request_id Idempotency key.
	 * @return array<int, array<string, mixed>> One result per change, in order.
	 */
	public static function apply( array $changes, bool $dry_run = false, string $source = '', string $actor = 'orchly', string $request_id = '' ): array {
		if ( $dry_run || '' === $request_id ) {
			return self::apply_all( $changes, $dry_run, $source, $actor );
		}

		$source = substr( $source . '#req:' . $request_id, 0, 191 );
		$lock   = 'request:' . $source;
		// Two copies arriving together: the second waits for the first to finish, then finds its rows.
		if ( ! Lock::acquire( $lock, 20 ) ) {
			return array_fill( 0, count( $changes ), self::fail( 'orchly_busy', 'The same change set is still being applied. Try again in a moment.' ) );
		}
		try {
			$existing = ChangeLog::ids_for_source( $source );
			if ( $existing ) {
				$duplicate = array_merge(
					self::fail( 'orchly_duplicate_request', 'This change set was already applied.' ),
					array( 'change_ids' => $existing )
				);
				return array_fill( 0, count( $changes ), $duplicate );
			}
			return self::apply_all( $changes, false, $source, $actor );
		} finally {
			Lock::release( $lock );
		}
	}

	/**
	 * Apply without idempotency.
	 *
	 * @param array<int, mixed> $changes Changes.
	 * @param bool              $dry_run Dry run.
	 * @param string            $source  Source.
	 * @param string            $actor   Actor.
	 * @return array<int, array<string, mixed>>
	 */
	private static function apply_all( array $changes, bool $dry_run, string $source, string $actor ): array {
		$results = array();
		foreach ( $changes as $change ) {
			$results[] = self::apply_one( $change, $dry_run, $source, $actor );
		}
		return $results;
	}

	/**
	 * Apply one change.
	 *
	 * @param mixed  $change  Change.
	 * @param bool   $dry_run Dry run.
	 * @param string $source  Source.
	 * @param string $actor   Actor.
	 * @return array<string, mixed>
	 */
	private static function apply_one( $change, bool $dry_run, string $source, string $actor ): array {
		if ( ! is_array( $change ) || empty( $change['field'] ) || ! is_string( $change['field'] ) ) {
			return self::fail( 'orchly_invalid_change', 'Each change needs a field.' );
		}
		$handler = Plugin::changes()->for_field( $change['field'] );
		if ( null === $handler ) {
			return self::fail( 'orchly_unknown_field', sprintf( 'Unknown field "%s".', $change['field'] ) );
		}
		// Permissions limit Orchly. An administrator acting in WordPress is not limited by them.
		if ( 'orchly' === $actor && ! Settings::allows( $handler->scope() ) ) {
			return self::fail_from( Settings::not_allowed( $handler->scope() ) );
		}

		$outcome = $handler->apply( $change, $dry_run );
		if ( is_wp_error( $outcome ) ) {
			return self::fail_from( $outcome );
		}

		$change_id = null;
		if ( ! $dry_run ) {
			$change_id = ChangeLog::log(
				array_merge(
					$outcome,
					array(
						'source' => $source,
						'actor'  => $actor,
					)
				)
			);
			do_action( 'orchly_change_applied', $change_id, $outcome, $change );
		}

		return array(
			'ok'        => true,
			'change_id' => $change_id,
			'field'     => $outcome['field'],
			'target'    => isset( $outcome['target'] ) ? $outcome['target'] : null,
			'before'    => isset( $outcome['before'] ) ? $outcome['before'] : null,
			'after'     => isset( $outcome['after'] ) ? $outcome['after'] : null,
			'via'       => isset( $outcome['via'] ) ? $outcome['via'] : 'orchly',
			'dry_run'   => $dry_run,
		);
	}

	/**
	 * Put back the value a change replaced.
	 *
	 * @param int    $id    Change id.
	 * @param bool   $force Undo even if the value changed since.
	 * @param string $actor `orchly` or `admin`.
	 * @return array<string, mixed> `{ok, id}` or `{ok: false, id, error}`.
	 */
	public static function revert( int $id, bool $force = false, string $actor = 'orchly' ): array {
		$row = ChangeLog::find( $id );
		if ( ! $row ) {
			return self::with_id( self::fail( 'orchly_not_found', sprintf( 'No change with id %d.', $id ) ), $id );
		}
		if ( 'reverted' === $row['status'] ) {
			return self::with_id( self::fail( 'orchly_already_reverted', 'This change was already undone.' ), $id );
		}
		$handler = Plugin::changes()->for_kind( (string) $row['kind'] );
		if ( null === $handler ) {
			return self::with_id( self::fail( 'orchly_unknown_change', 'This kind of change cannot be undone.' ), $id );
		}
		if ( ! ChangeLog::claim( $id ) ) {
			$again = ChangeLog::find( $id );
			return $again && 'reverted' === $again['status']
				? self::with_id( self::fail( 'orchly_already_reverted', 'This change was already undone.' ), $id )
				: self::with_id( self::fail( 'orchly_busy', 'This change is being undone by another request.' ), $id );
		}

		try {
			$result = $handler->revert( $row, $force );
		} catch ( \Throwable $e ) {
			ChangeLog::release( $id );
			return self::with_id( self::fail( 'orchly_internal', 'WordPress hit an error undoing this change: ' . $e->getMessage() ), $id );
		}
		if ( is_wp_error( $result ) ) {
			ChangeLog::release( $id );
			return self::with_id( self::fail_from( $result ), $id );
		}

		ChangeLog::mark_reverted( $id, $actor );
		do_action( 'orchly_change_reverted', $id, $row, $actor );
		return array(
			'ok' => true,
			'id' => $id,
		);
	}

	/**
	 * The error a handler returns when undo would overwrite a later edit.
	 */
	public static function conflict(): \WP_Error {
		return Util::error( 'orchly_conflict', 'This was edited after Orchly changed it. Undoing would overwrite that edit.', 409 );
	}

	/**
	 * Failed result.
	 *
	 * @param string $code    Code.
	 * @param string $message Message.
	 * @return array<string, mixed>
	 */
	private static function fail( string $code, string $message ): array {
		return array(
			'ok'    => false,
			'error' => array(
				'code'    => $code,
				'message' => $message,
			),
		);
	}

	/**
	 * Failed result from an error.
	 *
	 * @param \WP_Error $error Error.
	 * @return array<string, mixed>
	 */
	private static function fail_from( \WP_Error $error ): array {
		return self::fail( (string) $error->get_error_code(), $error->get_error_message() );
	}

	/**
	 * Result with the change id.
	 *
	 * @param array<string, mixed> $result Result.
	 * @param int                  $id     Change id.
	 * @return array<string, mixed>
	 */
	private static function with_id( array $result, int $id ): array {
		return array_merge( $result, array( 'id' => $id ) );
	}
}
