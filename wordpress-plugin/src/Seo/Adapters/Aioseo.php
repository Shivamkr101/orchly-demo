<?php
/**
 * All in One SEO 4. Hook names verified against All in One SEO 5.0.1.1.
 *
 * @package Orchly
 */

namespace Orchly\Seo\Adapters;

use Orchly\Seo\Adapter;
use Orchly\Seo\Output;

defined( 'ABSPATH' ) || exit;

/**
 * All in One SEO adapter.
 */
final class Aioseo implements Adapter {

	/**
	 * Id.
	 */
	public function id(): string {
		return 'aioseo';
	}

	/**
	 * Name.
	 */
	public function name(): string {
		return 'All in One SEO';
	}

	/**
	 * Version when active.
	 */
	public function version(): ?string {
		if ( ! function_exists( 'aioseo' ) && ! defined( 'AIOSEO_VERSION' ) ) {
			return null;
		}
		return defined( 'AIOSEO_VERSION' ) ? (string) constant( 'AIOSEO_VERSION' ) : '';
	}

	/**
	 * Hooks.
	 */
	public function register(): void {
		$o = Output::class;
		$p = Output::PRIORITY;
		add_filter( 'aioseo_title', array( $o, 'title' ), $p );
		add_filter( 'aioseo_description', array( $o, 'description' ), $p );
		add_filter( 'aioseo_canonical_url', array( $o, 'canonical' ), $p );
		add_filter( 'aioseo_robots_meta', array( $this, 'robots' ), $p );
		add_filter( 'aioseo_facebook_tags', array( $this, 'og' ), $p );
		add_filter( 'aioseo_schema_disable', array( $this, 'schema_disable' ), $p );
	}

	/**
	 * AIOSEO's robots map: directive => value, with no index or follow keys.
	 *
	 * @param mixed $robots Directives so far.
	 * @return mixed
	 */
	public function robots( $robots ) {
		$map = Output::robots_override();
		if ( null === $map ) {
			return $robots;
		}
		$out = array();
		foreach ( $map as $key => $val ) {
			if ( in_array( $key, array( 'index', 'follow' ), true ) ) {
				continue;
			}
			$out[ $key ] = true === $val ? $key : $key . ':' . $val;
		}
		return $out;
	}

	/**
	 * Open Graph tags as one array.
	 *
	 * @param mixed $tags Tags.
	 * @return mixed
	 */
	public function og( $tags ) {
		if ( ! is_array( $tags ) ) {
			return $tags;
		}
		foreach ( array(
			'og_title'       => 'og:title',
			'og_description' => 'og:description',
			'og_image'       => 'og:image',
		) as $field => $prop ) {
			Output::handled( $field );
			$v = Output::current( $field );
			if ( null !== $v ) {
				$tags[ $prop ] = $v;
			}
		}
		return $tags;
	}

	/**
	 * Silence AIOSEO's graph when Orchly's schema replaces it.
	 *
	 * @param mixed $disabled Disabled so far.
	 * @return mixed
	 */
	public function schema_disable( $disabled ) {
		return Output::replacing_schema() ? true : $disabled;
	}
}
