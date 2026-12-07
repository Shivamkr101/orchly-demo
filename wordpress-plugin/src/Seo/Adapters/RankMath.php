<?php
/**
 * Rank Math. Hook names verified against Rank Math 1.0.278.
 *
 * @package Orchly
 */

namespace Orchly\Seo\Adapters;

use Orchly\Seo\Adapter;
use Orchly\Seo\Output;

defined( 'ABSPATH' ) || exit;

/**
 * Rank Math adapter.
 */
final class RankMath implements Adapter {

	/**
	 * Id.
	 */
	public function id(): string {
		return 'rankmath';
	}

	/**
	 * Name.
	 */
	public function name(): string {
		return 'Rank Math';
	}

	/**
	 * Version when active.
	 */
	public function version(): ?string {
		return defined( 'RANK_MATH_VERSION' ) ? (string) constant( 'RANK_MATH_VERSION' ) : null;
	}

	/**
	 * Hooks.
	 */
	public function register(): void {
		$o = Output::class;
		$p = Output::PRIORITY;
		add_filter( 'rank_math/frontend/title', array( $o, 'title' ), $p );
		add_filter( 'rank_math/frontend/description', array( $o, 'description' ), $p );
		add_filter( 'rank_math/frontend/canonical', array( $o, 'canonical' ), $p );
		add_filter( 'rank_math/frontend/robots', array( $this, 'robots' ), $p );
		add_filter( 'rank_math/frontend/advanced_robots', array( $this, 'advanced_robots' ), $p );
		add_filter( 'rank_math/opengraph/facebook/og_title', array( $o, 'og_title' ), $p );
		add_filter( 'rank_math/opengraph/facebook/og_description', array( $o, 'og_description' ), $p );
		add_filter( 'rank_math/opengraph/facebook/og_image', array( $o, 'og_image' ), $p );
		add_filter( 'rank_math/json_ld', array( $o, 'empty_when_replacing' ), PHP_INT_MAX );
	}

	/**
	 * Index, follow and the boolean directives Rank Math knows.
	 *
	 * @param mixed $robots Directives so far.
	 * @return mixed
	 */
	public function robots( $robots ) {
		$map = Output::robots_override();
		if ( null === $map ) {
			return $robots;
		}
		$out = array(
			'index'  => isset( $map['noindex'] ) ? 'noindex' : 'index',
			'follow' => isset( $map['nofollow'] ) ? 'nofollow' : 'follow',
		);
		foreach ( array( 'noarchive', 'noimageindex', 'nosnippet' ) as $key ) {
			if ( isset( $map[ $key ] ) ) {
				$out[ $key ] = $key;
			}
		}
		return $out;
	}

	/**
	 * The `max-*` directives, which Rank Math prints separately.
	 *
	 * @param mixed $robots Directives so far.
	 * @return mixed
	 */
	public function advanced_robots( $robots ) {
		$map = Output::robots_override();
		if ( null === $map ) {
			return $robots;
		}
		$out = array();
		foreach ( array( 'max-snippet', 'max-image-preview', 'max-video-preview' ) as $key ) {
			if ( isset( $map[ $key ] ) ) {
				$out[ $key ] = $key . ':' . $map[ $key ];
			}
		}
		return $out;
	}
}
