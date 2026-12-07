<?php
/**
 * The site's robots.txt.
 *
 * @package Orchly
 */

namespace Orchly\Changes\Handlers;

use Orchly\Changes\Changes;
use Orchly\Changes\Handler;
use Orchly\Robots\RobotsTxt as Robots;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * robots.txt changes.
 */
final class RobotsTxt implements Handler {

	/**
	 * Fields.
	 *
	 * @return string[]
	 */
	public function fields(): array {
		return array( 'robots_txt' );
	}

	/**
	 * Kinds.
	 *
	 * @return string[]
	 */
	public function kinds(): array {
		return array( 'robots_txt' );
	}

	/**
	 * Permission.
	 */
	public function scope(): string {
		return 'robots_txt';
	}

	/**
	 * Apply.
	 *
	 * @param array<string, mixed> $change  Change.
	 * @param bool                 $dry_run Dry run.
	 * @return array<string, mixed>|\WP_Error
	 */
	public function apply( array $change, bool $dry_run ) {
		if ( ! Robots::available() ) {
			return Util::error(
				'orchly_robots_unavailable',
				Robots::physical_file()
					? 'This site has a robots.txt file on disk, which the web server serves before WordPress runs. Edit that file instead.'
					: 'WordPress is installed in a subdirectory, so it does not serve the robots.txt crawlers read.'
			);
		}
		$after = Robots::sanitize( isset( $change['value'] ) ? $change['value'] : null );
		if ( is_wp_error( $after ) ) {
			return $after;
		}
		$before = Robots::override();
		if ( ! $dry_run ) {
			Robots::set( $after );
		}
		return array(
			'kind'        => 'robots_txt',
			'target_type' => 'site',
			'field'       => 'robots_txt',
			'before'      => $before,
			'after'       => $after,
			'via'         => 'orchly',
			'target'      => array(
				'site' => true,
				'url'  => home_url( '/robots.txt' ),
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
		if ( ! $force && ! Util::same( Robots::override(), $row['after'] ) ) {
			return Changes::conflict();
		}
		Robots::set( is_string( $row['before'] ) ? $row['before'] : null );
		return true;
	}
}
