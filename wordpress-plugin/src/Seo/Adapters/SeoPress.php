<?php
/**
 * SEOPress. Hook names verified against SEOPress 10.4. SEOPress filters whole tags, not values.
 *
 * @package Orchly
 */

namespace Orchly\Seo\Adapters;

use Orchly\Seo\Adapter;
use Orchly\Seo\Output;

defined( 'ABSPATH' ) || exit;

/**
 * SEOPress adapter.
 */
final class SeoPress implements Adapter {

	/**
	 * Id.
	 */
	public function id(): string {
		return 'seopress';
	}

	/**
	 * Name.
	 */
	public function name(): string {
		return 'SEOPress';
	}

	/**
	 * Version when active.
	 */
	public function version(): ?string {
		return defined( 'SEOPRESS_VERSION' ) ? (string) constant( 'SEOPRESS_VERSION' ) : null;
	}

	/**
	 * Hooks.
	 */
	public function register(): void {
		$o = Output::class;
		$p = Output::PRIORITY;
		add_filter( 'seopress_titles_title', array( $o, 'title' ), $p );
		add_filter( 'seopress_titles_desc', array( $o, 'description' ), $p );
		add_filter( 'seopress_titles_canonical', array( $this, 'canonical' ), $p );
		add_filter( 'seopress_titles_robots', array( $this, 'robots' ), $p );
		add_filter( 'seopress_social_og_title', array( $this, 'og_title' ), $p );
		add_filter( 'seopress_social_og_desc', array( $this, 'og_description' ), $p );
		add_filter( 'seopress_social_og_thumb', array( $this, 'og_image' ), $p );
		add_filter( 'seopress_schemas_organization_html', array( $o, 'blank_when_replacing' ), $p );
		add_filter( 'seopress_schemas_website_html', array( $o, 'blank_when_replacing' ), $p );
	}

	/**
	 * Canonical tag.
	 *
	 * @param mixed $html Tag so far.
	 * @return mixed
	 */
	public function canonical( $html ) {
		$v = Output::current( 'canonical' );
		return is_string( $v ) ? sprintf( '<link rel="canonical" href="%s" />', esc_url( $v ) ) : $html;
	}

	/**
	 * SEOPress prints its own robots tag but leaves core's in place, so an override sent through both
	 * would print two. Core's tag carries the override (Output::core_robots) and this one is dropped.
	 *
	 * @param mixed $html Tag so far.
	 * @return mixed
	 */
	public function robots( $html ) {
		return null === Output::current( 'robots' ) ? $html : '';
	}

	/**
	 * Open Graph title tag.
	 *
	 * @param mixed $html Tag so far.
	 * @return mixed
	 */
	public function og_title( $html ) {
		Output::handled( 'og_title' );
		$v = Output::current( 'og_title' );
		return is_string( $v ) ? sprintf( '<meta property="og:title" content="%s" />', esc_attr( $v ) ) . "\n" : $html;
	}

	/**
	 * Open Graph description tag.
	 *
	 * @param mixed $html Tag so far.
	 * @return mixed
	 */
	public function og_description( $html ) {
		Output::handled( 'og_description' );
		$v = Output::current( 'og_description' );
		return is_string( $v ) ? sprintf( '<meta property="og:description" content="%s" />', esc_attr( $v ) ) . "\n" : $html;
	}

	/**
	 * Open Graph image tag.
	 *
	 * @param mixed $html Tag so far.
	 * @return mixed
	 */
	public function og_image( $html ) {
		Output::handled( 'og_image' );
		$v = Output::current( 'og_image' );
		return is_string( $v ) ? sprintf( '<meta property="og:image" content="%s" />', esc_url( $v ) ) . "\n" : $html;
	}
}
