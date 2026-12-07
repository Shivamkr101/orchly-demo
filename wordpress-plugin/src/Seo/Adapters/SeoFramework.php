<?php
/**
 * The SEO Framework. Hook names verified against The SEO Framework 5.2.3.
 *
 * @package Orchly
 */

namespace Orchly\Seo\Adapters;

use Orchly\Seo\Adapter;
use Orchly\Seo\Output;

defined( 'ABSPATH' ) || exit;

/**
 * The SEO Framework adapter.
 */
final class SeoFramework implements Adapter {

	/**
	 * Id.
	 */
	public function id(): string {
		return 'tsf';
	}

	/**
	 * Name.
	 */
	public function name(): string {
		return 'The SEO Framework';
	}

	/**
	 * Version when active.
	 */
	public function version(): ?string {
		return defined( 'THE_SEO_FRAMEWORK_VERSION' ) ? (string) constant( 'THE_SEO_FRAMEWORK_VERSION' ) : null;
	}

	/**
	 * Hooks.
	 */
	public function register(): void {
		$o = Output::class;
		$p = Output::PRIORITY;
		add_filter( 'the_seo_framework_pre_get_document_title', array( $o, 'title' ), $p );
		add_filter( 'the_seo_framework_custom_field_description', array( $o, 'description' ), $p );
		add_filter( 'the_seo_framework_generated_description', array( $o, 'description' ), $p );
		add_filter( 'the_seo_framework_robots_meta_array', array( $this, 'robots' ), $p );
		add_filter( 'the_seo_framework_meta_render_data', array( $this, 'render_data' ), $p );
		add_filter( 'the_seo_framework_schema_graph_data', array( $o, 'empty_when_replacing' ), $p );
	}

	/**
	 * Like SEOPress, TSF prints its own robots tag beside core's; core's carries the override.
	 *
	 * @param mixed $robots Directives so far.
	 * @return mixed
	 */
	public function robots( $robots ) {
		return null === Output::current( 'robots' ) ? $robots : array();
	}

	/**
	 * TSF exposes canonical and Open Graph only as rendered tag data.
	 *
	 * @param mixed $tags Tag id => tag definition.
	 * @return mixed
	 */
	public function render_data( $tags ) {
		if ( ! is_array( $tags ) ) {
			return $tags;
		}
		$canonical = Output::current( 'canonical' );
		if ( null !== $canonical && isset( $tags['canonical']['attributes']['href'] ) ) {
			$tags['canonical']['attributes']['href'] = $canonical;
		}
		foreach ( array(
			'og_title'       => 'og:title',
			'og_description' => 'og:description',
			'og_image'       => 'og:image:0',
		) as $field => $id ) {
			if ( ! isset( $tags[ $id ] ) ) {
				continue;
			}
			Output::handled( $field );
			$v = Output::current( $field );
			if ( null !== $v && isset( $tags[ $id ]['attributes']['content'] ) ) {
				$tags[ $id ]['attributes']['content'] = $v;
			}
		}
		return $tags;
	}
}
