<?php
/**
 * SEO head values Orchly set on a page, written THROUGH whichever SEO plugin owns the head.
 *
 * The 3.x plugin echoed its own tags into wp_head, so on a Yoast or Rank Math site a canonical fix
 * produced two canonical tags. Here every value goes through the active plugin's own output filter
 * (Seo\Adapters), so exactly one tag is printed. Tags are printed directly only for what no plugin
 * handled on this request.
 *
 * @package Orchly
 */

namespace Orchly\Seo;

use Orchly\Settings;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * SEO output and the callbacks adapters share.
 */
final class Output {

	/** Late enough to run after each SEO plugin's own callbacks on the same hook. */
	const PRIORITY = 99999;

	/**
	 * Fields an SEO plugin actually handled on this request. Being installed is not enough: a plugin
	 * that is not configured, or has a module off, never runs its output, and the tag must come from
	 * here instead. Filled by the callbacks as they fire.
	 *
	 * @var array<string, bool>
	 */
	private static $handled = array();

	/**
	 * Register output for front-end requests.
	 */
	public static function init(): void {
		if ( ( is_admin() && ! wp_doing_ajax() ) || null !== self::blocked() ) {
			return;
		}
		$c = __CLASS__;

		// Core filters run last so the value holds whichever plugin builds the title tag.
		add_filter( 'pre_get_document_title', array( $c, 'core_title' ), PHP_INT_MAX - 10 );
		add_filter( 'wp_title', array( $c, 'core_title' ), PHP_INT_MAX - 10 );
		add_filter( 'get_canonical_url', array( $c, 'canonical' ), self::PRIORITY );
		add_filter( 'wp_robots', array( $c, 'core_robots' ), PHP_INT_MAX );
		add_action( 'wp_head', array( $c, 'print_fallback_tags' ), 90 );
		add_action( 'wp_head', array( $c, 'print_schema' ), 99 );

		foreach ( Detector::active_adapters() as $adapter ) {
			$adapter->register();
		}
	}

	/**
	 * Why SEO values cannot be written or shown right now, or null when they can.
	 */
	public static function blocked(): ?\WP_Error {
		$unsupported = Detector::unsupported();
		if ( $unsupported ) {
			return Util::error(
				'orchly_seo_unsupported',
				sprintf( '%s is active on this site. Orchly cannot write SEO tags through it without risking duplicate tags, so SEO changes are off while it is active.', $unsupported[0]['name'] ),
				409
			);
		}
		if ( ! Settings::prefs()['seo_output'] ) {
			return Util::error( 'orchly_seo_output_off', 'SEO changes from Orchly are switched off in WordPress, under Orchly, Settings.', 409 );
		}
		return null;
	}

	/**
	 * Mark a field as printed by an SEO plugin on this request.
	 *
	 * @param string $field Field.
	 */
	public static function handled( string $field ): void {
		self::$handled[ $field ] = true;
	}

	/**
	 * The post whose overrides apply to this request, or 0.
	 */
	private static function target_id(): int {
		if ( is_admin() || ! did_action( 'wp' ) ) {
			return 0;
		}
		if ( is_singular() ) {
			return (int) get_queried_object_id();
		}
		if ( is_home() && ! is_front_page() ) {
			return (int) get_option( 'page_for_posts' );
		}
		return 0;
	}

	/**
	 * Orchly's value for a field on this request.
	 *
	 * @param string $field One of Overrides::FIELDS.
	 * @return mixed|null
	 */
	public static function current( string $field ) {
		$id = self::target_id();
		return $id ? Overrides::get( $id, $field ) : null;
	}

	/**
	 * Parsed robots override, or null.
	 *
	 * @return array<string, true|string>|null
	 */
	public static function robots_override(): ?array {
		$v = self::current( 'robots' );
		return is_string( $v ) ? Overrides::robots_map( $v ) : null;
	}

	/**
	 * Whether the schema override replaces the SEO plugin's graph.
	 */
	public static function replacing_schema(): bool {
		$v = self::current( 'schema' );
		return is_array( $v ) && isset( $v['mode'] ) && 'replace' === $v['mode'];
	}

	/**
	 * Title through an SEO plugin, which escapes its own output.
	 *
	 * @param mixed $value Title so far.
	 * @return mixed
	 */
	public static function title( $value ) {
		$v = self::current( 'title' );
		return null === $v ? $value : $v;
	}

	/**
	 * Core prints a short-circuited title as given, without escaping it, so only this path escapes.
	 *
	 * @param mixed $value Title so far.
	 * @return mixed
	 */
	public static function core_title( $value ) {
		$v = self::current( 'title' );
		return is_string( $v ) ? esc_html( $v ) : $value;
	}

	/**
	 * Description.
	 *
	 * @param mixed $value Description so far.
	 * @return mixed
	 */
	public static function description( $value ) {
		self::handled( 'description' );
		$v = self::current( 'description' );
		return null === $v ? $value : $v;
	}

	/**
	 * Canonical URL.
	 *
	 * @param mixed $value Canonical so far.
	 * @return mixed
	 */
	public static function canonical( $value ) {
		$v = self::current( 'canonical' );
		return null === $v ? $value : $v;
	}

	/**
	 * WordPress core's robots tag. Carries the override on its own and alongside Yoast (which feeds
	 * wp_robots), SEOPress and The SEO Framework. Rank Math and All in One SEO remove every wp_robots
	 * filter, this one included, and print the override through their own filters instead.
	 *
	 * @param mixed $robots Directives so far.
	 * @return mixed
	 */
	public static function core_robots( $robots ) {
		$map = self::robots_override();
		return null === $map ? $robots : $map;
	}

	/**
	 * Open Graph title.
	 *
	 * @param mixed $value Value so far.
	 * @return mixed
	 */
	public static function og_title( $value ) {
		self::handled( 'og_title' );
		$v = self::current( 'og_title' );
		return null === $v ? $value : $v;
	}

	/**
	 * Open Graph description.
	 *
	 * @param mixed $value Value so far.
	 * @return mixed
	 */
	public static function og_description( $value ) {
		self::handled( 'og_description' );
		$v = self::current( 'og_description' );
		return null === $v ? $value : $v;
	}

	/**
	 * Open Graph image.
	 *
	 * @param mixed $value Value so far.
	 * @return mixed
	 */
	public static function og_image( $value ) {
		self::handled( 'og_image' );
		$v = self::current( 'og_image' );
		return null === $v ? $value : $v;
	}

	/**
	 * Empty array when the schema override replaces the plugin's graph.
	 *
	 * @param mixed $data Graph data.
	 * @return mixed
	 */
	public static function empty_when_replacing( $data ) {
		return self::replacing_schema() ? array() : $data;
	}

	/**
	 * Empty string when the schema override replaces the plugin's graph.
	 *
	 * @param mixed $html Graph markup.
	 * @return mixed
	 */
	public static function blank_when_replacing( $html ) {
		return self::replacing_schema() ? '' : $html;
	}

	/**
	 * Orchly's schema block. Always its own block; "replace" also silences the plugin's graph.
	 */
	public static function print_schema(): void {
		$v = self::current( 'schema' );
		if ( ! is_array( $v ) || empty( $v['json'] ) ) {
			return;
		}
		$data = json_decode( (string) $v['json'], true );
		if ( ! is_array( $data ) ) {
			return;
		}
		// JSON_HEX_TAG turns < and > into < and >, so a string can never close the script.
		$json = wp_json_encode( $data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
		if ( false !== $json ) {
			echo '<script type="application/ld+json" class="orchly-schema">' . $json . "</script>\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON encoded with JSON_HEX_TAG.
		}
	}

	/**
	 * Description and Open Graph values no SEO plugin handled on this request. WordPress core prints
	 * neither, and an installed SEO plugin may not be running its output.
	 */
	public static function print_fallback_tags(): void {
		$tags = array(
			'description'    => 'name="description"',
			'og_title'       => 'property="og:title"',
			'og_description' => 'property="og:description"',
			'og_image'       => 'property="og:image"',
		);
		foreach ( $tags as $field => $attribute ) {
			if ( isset( self::$handled[ $field ] ) ) {
				continue;
			}
			$value = self::current( $field );
			if ( is_string( $value ) ) {
				echo '<meta ' . $attribute . ' content="' . esc_attr( 'og_image' === $field ? esc_url( $value ) : $value ) . "\" />\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Attribute name is a constant above.
			}
		}
	}
}
