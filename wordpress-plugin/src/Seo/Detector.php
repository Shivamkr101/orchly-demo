<?php
/**
 * Which SEO plugins are active, and whether Orchly can write through them.
 *
 * Supported plugins have an Adapter. Other SEO plugins that print their own head tags are detected too:
 * with one of them active, a value Orchly printed could sit next to that plugin's tag for the same
 * field, which is worse than the defect it was sent to fix. So while one is active, SEO changes are off,
 * Orchly is told why, and the WordPress screen says so.
 *
 * @package Orchly
 */

namespace Orchly\Seo;

defined( 'ABSPATH' ) || exit;

/**
 * SEO plugin detection.
 */
final class Detector {

	/**
	 * Active SEO plugins, cached once every plugin has loaded.
	 *
	 * @var array<int, array{id: string, name: string, version: string, supported: bool}>|null
	 */
	private static $active = null;

	/**
	 * Adapters, built once.
	 *
	 * @var Adapter[]|null
	 */
	private static $adapters = null;

	/**
	 * Every known adapter.
	 *
	 * @return Adapter[]
	 */
	public static function adapters(): array {
		if ( null === self::$adapters ) {
			$adapters       = apply_filters(
				'orchly_seo_adapters',
				array(
					new Adapters\Yoast(),
					new Adapters\RankMath(),
					new Adapters\Aioseo(),
					new Adapters\SeoPress(),
					new Adapters\SeoFramework(),
				)
			);
			self::$adapters = array_values(
				array_filter(
					is_array( $adapters ) ? $adapters : array(),
					static function ( $adapter ) {
						return $adapter instanceof Adapter;
					}
				)
			);
		}
		return self::$adapters;
	}

	/**
	 * Adapters whose plugin is active.
	 *
	 * @return Adapter[]
	 */
	public static function active_adapters(): array {
		return array_values(
			array_filter(
				self::adapters(),
				static function ( Adapter $adapter ) {
					return null !== $adapter->version();
				}
			)
		);
	}

	/**
	 * Every active SEO plugin, supported ones first.
	 *
	 * @return array<int, array{id: string, name: string, version: string, supported: bool}>
	 */
	public static function active(): array {
		if ( null !== self::$active ) {
			return self::$active;
		}
		$found = array();
		foreach ( self::active_adapters() as $adapter ) {
			$found[] = array(
				'id'        => $adapter->id(),
				'name'      => $adapter->name(),
				'version'   => (string) $adapter->version(),
				'supported' => true,
			);
		}
		foreach ( self::unsupported_plugins() as $plugin ) {
			$found[] = array(
				'id'        => 'unsupported',
				'name'      => $plugin[0],
				'version'   => $plugin[1],
				'supported' => false,
			);
		}
		// Only cache once every plugin has loaded, or an early caller would freeze an incomplete list.
		if ( did_action( 'plugins_loaded' ) ) {
			self::$active = $found;
		}
		return $found;
	}

	/**
	 * Active SEO plugins Orchly cannot write through.
	 *
	 * @return array<int, array{id: string, name: string, version: string, supported: bool}>
	 */
	public static function unsupported(): array {
		return array_values(
			array_filter(
				self::active(),
				static function ( array $plugin ) {
					return ! $plugin['supported'];
				}
			)
		);
	}

	/**
	 * The plugin a change is written through: an unsupported one blocks writes, so it is reported first;
	 * then the first supported one; then WordPress itself.
	 *
	 * @return array{id: string, name: string, version: string}
	 */
	public static function primary(): array {
		foreach ( array( self::unsupported(), self::active() ) as $list ) {
			if ( $list ) {
				return array(
					'id'      => $list[0]['id'],
					'name'    => $list[0]['name'],
					'version' => $list[0]['version'],
				);
			}
		}
		return array(
			'id'      => 'core',
			'name'    => 'WordPress',
			'version' => (string) get_bloginfo( 'version' ),
		);
	}

	/**
	 * SEO plugins that print head tags and have no adapter, as [name, version].
	 *
	 * Checks were taken from each plugin's own main file: constants and classes it defines when loaded,
	 * specific enough not to match an unrelated plugin (SEO Simple Pack's SSP_VERSION is shared with a
	 * podcasting plugin, so its class is used instead).
	 *
	 * @return array<int, array{0: string, 1: string}>
	 */
	private static function unsupported_plugins(): array {
		$found   = array();
		$version = static function ( string $constant ): string {
			return defined( $constant ) ? (string) constant( $constant ) : '';
		};
		if ( defined( 'SQ_VERSION' ) && defined( 'SQ_STABLE_VERSION' ) ) {
			$found[] = array( 'Squirrly SEO', $version( 'SQ_VERSION' ) );
		}
		if ( class_exists( 'SmartCrawl\SmartCrawl', false ) || defined( 'SMARTCRAWL_VERSION' ) ) {
			$found[] = array( 'SmartCrawl', $version( 'SMARTCRAWL_VERSION' ) );
		}
		if ( defined( 'SLIM_SEO_VER' ) ) {
			$found[] = array( 'Slim SEO', $version( 'SLIM_SEO_VER' ) );
		}
		if ( defined( 'SURERANK_VERSION' ) ) {
			$found[] = array( 'SureRank', $version( 'SURERANK_VERSION' ) );
		}
		if ( class_exists( 'SEO_SIMPLE_PACK', false ) ) {
			$found[] = array( 'SEO Simple Pack', $version( 'SSP_VERSION' ) );
		}
		// All in One SEO 4 is supported; the 3.x "Pack" it replaced defines only AIOSEOP_VERSION.
		if ( defined( 'AIOSEOP_VERSION' ) && ! defined( 'AIOSEO_VERSION' ) && ! function_exists( 'aioseo' ) ) {
			$found[] = array( 'All in One SEO Pack 3', $version( 'AIOSEOP_VERSION' ) );
		}
		return $found;
	}
}
