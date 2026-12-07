<?php
/**
 * SEO head values on a post: title, description, canonical, robots, Open Graph and schema.
 *
 * @package Orchly
 */

namespace Orchly\Changes\Handlers;

use Orchly\Changes\Changes;
use Orchly\Changes\Handler;
use Orchly\Content\Posts;
use Orchly\Seo\Detector;
use Orchly\Seo\Output;
use Orchly\Seo\Overrides;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * SEO field changes.
 */
final class SeoField implements Handler {

	/**
	 * Fields.
	 *
	 * @return string[]
	 */
	public function fields(): array {
		return Overrides::FIELDS;
	}

	/**
	 * Kinds.
	 *
	 * @return string[]
	 */
	public function kinds(): array {
		return array( 'seo' );
	}

	/**
	 * Permission.
	 */
	public function scope(): string {
		return 'seo';
	}

	/**
	 * Apply.
	 *
	 * @param array<string, mixed> $change  Change.
	 * @param bool                 $dry_run Dry run.
	 * @return array<string, mixed>|\WP_Error
	 */
	public function apply( array $change, bool $dry_run ) {
		$blocked = Output::blocked();
		if ( null !== $blocked ) {
			return $blocked;
		}
		$id = Posts::resolve_target( isset( $change['target'] ) ? $change['target'] : null );
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		if ( ! current_user_can( 'edit_post', $id ) ) {
			return Util::error( 'orchly_forbidden', 'The connected WordPress user cannot edit this post.', 403 );
		}

		$field = (string) $change['field'];
		$after = Overrides::sanitize( $field, array_key_exists( 'value', $change ) ? $change['value'] : null );
		if ( is_wp_error( $after ) ) {
			return $after;
		}
		$before = Overrides::get( $id, $field );
		if ( ! $dry_run ) {
			Overrides::set( $id, $field, $after );
		}

		return array(
			'kind'        => 'seo',
			'target_type' => 'post',
			'target_id'   => $id,
			'field'       => $field,
			'before'      => $before,
			'after'       => $after,
			'via'         => Detector::primary()['id'],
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
		$field   = (string) $row['field'];
		if ( ! $force && ! Util::same( Overrides::get( $post_id, $field ), $row['after'] ) ) {
			return Changes::conflict();
		}
		Overrides::set( $post_id, $field, $row['before'] );
		return true;
	}
}
