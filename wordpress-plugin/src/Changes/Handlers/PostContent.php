<?php
/**
 * The full body of an existing post, for edits like retargeting a broken link.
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
 * Post body changes.
 */
final class PostContent implements Handler {

	/**
	 * Fields.
	 *
	 * @return string[]
	 */
	public function fields(): array {
		return array( 'content' );
	}

	/**
	 * Kinds.
	 *
	 * @return string[]
	 */
	public function kinds(): array {
		return array( 'content' );
	}

	/**
	 * Permission.
	 */
	public function scope(): string {
		return 'edit_content';
	}

	/**
	 * Apply.
	 *
	 * @param array<string, mixed> $change  Change.
	 * @param bool                 $dry_run Dry run.
	 * @return array<string, mixed>|\WP_Error
	 */
	public function apply( array $change, bool $dry_run ) {
		$id = Posts::resolve_target( isset( $change['target'] ) ? $change['target'] : null );
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		if ( ! current_user_can( 'edit_post', $id ) ) {
			return Util::error( 'orchly_forbidden', 'The connected WordPress user cannot edit this post.', 403 );
		}
		$value = isset( $change['value'] ) ? $change['value'] : null;
		if ( ! is_string( $value ) ) {
			return Util::error( 'orchly_invalid_value', 'content must be the full post body as HTML.' );
		}

		$before = Posts::body( $id );
		$after  = $value;
		if ( ! $dry_run ) {
			$result = wp_update_post(
				wp_slash(
					array(
						'ID'           => $id,
						'post_content' => $value,
					)
				),
				true
			);
			if ( is_wp_error( $result ) ) {
				return $result;
			}
			// Record what WordPress actually stored, so undo can tell whether anyone edited it since.
			clean_post_cache( $id );
			$after = Posts::body( $id );
		}

		return array(
			'kind'        => 'content',
			'target_type' => 'post',
			'target_id'   => $id,
			'field'       => 'content',
			'before'      => $before,
			'after'       => $after,
			'via'         => 'orchly',
			'target'      => Posts::target_summary( $id ),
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
		$post_id = (int) $row['target_id'];
		if ( ! get_post( $post_id ) ) {
			return Util::error( 'orchly_not_found', 'The post no longer exists.', 404 );
		}
		if ( ! $force && ! Util::same( Posts::body( $post_id ), $row['after'] ) ) {
			return Changes::conflict();
		}
		$result = wp_update_post(
			wp_slash(
				array(
					'ID'           => $post_id,
					'post_content' => (string) $row['before'],
				)
			),
			true
		);
		return is_wp_error( $result ) ? $result : true;
	}
}
