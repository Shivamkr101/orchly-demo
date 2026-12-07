<?php
/**
 * Yoast SEO. Hook names verified against Yoast SEO 28.4.
 *
 * @package Orchly
 */

namespace Orchly\Seo\Adapters;

use Orchly\Seo\Adapter;
use Orchly\Seo\Output;

defined( 'ABSPATH' ) || exit;

/**
 * Yoast SEO adapter.
 */
final class Yoast implements Adapter {

	/**
	 * Id.
	 */
	public function id(): string {
		return 'yoast';
	}

	/**
	 * Name.
	 */
	public function name(): string {
		return 'Yoast SEO';
	}

	/**
	 * Version when active.
	 */
	public function version(): ?string {
		return defined( 'WPSEO_VERSION' ) ? (string) constant( 'WPSEO_VERSION' ) : null;
	}

	/**
	 * Hooks.
	 */
	public function register(): void {
		$o = Output::class;
		$p = Output::PRIORITY;
		add_filter( 'wpseo_title', array( $o, 'title' ), $p );
		add_filter( 'wpseo_metadesc', array( $o, 'description' ), $p );
		add_filter( 'wpseo_canonical', array( $o, 'canonical' ), $p );
		add_filter( 'wpseo_robots_array', array( $this, 'robots' ), $p );
		add_filter( 'wpseo_opengraph_title', array( $o, 'og_title' ), $p );
		add_filter( 'wpseo_opengraph_desc', array( $o, 'og_description' ), $p );
		add_filter( 'wpseo_opengraph_image', array( $o, 'og_image' ), $p );
		add_filter( 'wpseo_add_opengraph_images', array( $this, 'add_image' ), $p );
		add_filter( 'wpseo_json_ld_output', array( $this, 'schema_output' ), $p );
	}

	/**
	 * Yoast's robots array: index and follow keys, then extra directives.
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
		foreach ( $map as $key => $val ) {
			if ( ! in_array( $key, array( 'index', 'noindex', 'follow', 'nofollow' ), true ) ) {
				$out[ $key ] = true === $val ? $key : $key . ':' . $val;
			}
		}
		return $out;
	}

	/**
	 * Yoast only runs its og:image filter on images it already has. When it has none, add Orchly's.
	 *
	 * @param mixed $container Yoast image container.
	 * @return mixed
	 */
	public function add_image( $container ) {
		Output::handled( 'og_image' );
		$v = Output::current( 'og_image' );
		if ( is_string( $v ) && is_object( $container ) && method_exists( $container, 'has_images' ) && method_exists( $container, 'add_image_by_url' ) && ! $container->has_images() ) {
			$container->add_image_by_url( $v );
		}
		return $container;
	}

	/**
	 * Silence Yoast's graph when Orchly's schema replaces it.
	 *
	 * @param mixed $data Graph.
	 * @return mixed
	 */
	public function schema_output( $data ) {
		return Output::replacing_schema() ? false : $data;
	}
}
