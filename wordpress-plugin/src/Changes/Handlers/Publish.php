<?php
/**
 * Undo for content Orchly created or updated through the content routes.
 *
 * Publishes are logged by Content\Posts, not applied through a change request, so this handler has no
 * fields: it only knows how to put a post back.
 *
 * @package Orchly
 */

namespace Orchly\Changes\Handlers;

use Orchly\Changes\Changes;
use Orchly\Changes\Handler;
use Orchly\Content\Posts;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Publish undo.
 */
final class Publish implements Handler {

	/**
	 * Fields.
	 *
	 * @return string[]
	 */
	public function fields(): array {
		return array();
	}

	/**
	 * Kinds.
	 *
	 * @return string[]
	 */
	public function kinds(): array {
		return array( 'publish' );
	}

	/**
	 * Permission.
	 */
	public function scope(): string {
		return 'create_content';
	}

	/**
	 * Never called: publishes go through the content routes.
	 *
	 * @param array<string, mixed> $change  Change.
	 * @param bool                 $dry_run Dry run.
	 * @return \WP_Error
	 */
	public function apply( array $change, bool $dry_run ) {
		return Util::error( 'orchly_unknown_field', 'Publish through POST /content.' );
	}

	/**
	 * Undo a create (move to trash) or an update (restore the fields it changed).
	 *
	 * @param array<string, mixed> $row   Change log row.
	 * @param bool                 $force Force.
	 * @return true|\WP_Error
	 */
	public function revert( array $row, bool $force ) {
		$post_id = (int) $row['target_id'];

		if ( 'create' === $row['field'] ) {
			if ( get_post( $post_id ) && ! wp_trash_post( $post_id ) ) {
				return Util::error( 'orchly_revert_failed', 'The post could not be moved to the trash.' );
			}
			return true;
		}

		if ( ! get_post( $post_id ) ) {
			return Util::error( 'orchly_not_found', 'The post no longer exists.', 404 );
		}
		$after = is_array( $row['after'] ) ? $row['after'] : array();
		if ( ! $force && ! Util::same( Posts::snapshot( $post_id, array_keys( $after ) ), $after ) ) {
			return Changes::conflict();
		}
		return Posts::restore( $post_id, is_array( $row['before'] ) ? $row['before'] : array() );
	}
}
