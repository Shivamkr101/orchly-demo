<?php
/**
 * Loads `Orchly\Foo\Bar` from `src/Foo/Bar.php`. No Composer at runtime, so nothing extra ships.
 *
 * @package Orchly
 */

namespace Orchly;

defined( 'ABSPATH' ) || exit;

/**
 * PSR-4 autoloader for the `Orchly\` namespace.
 */
final class Autoloader {

	/**
	 * Directory holding the namespace root, with a trailing slash.
	 *
	 * @var string
	 */
	private static $dir = '';

	/**
	 * Start autoloading.
	 *
	 * @param string $dir Directory holding the namespace root, with a trailing slash.
	 */
	public static function register( string $dir ): void {
		self::$dir = $dir;
		spl_autoload_register( array( __CLASS__, 'load' ) );
	}

	/**
	 * Load one class.
	 *
	 * @param string $class_name Fully qualified class name.
	 */
	public static function load( string $class_name ): void {
		if ( 0 !== strpos( $class_name, __NAMESPACE__ . '\\' ) ) {
			return;
		}
		$file = self::$dir . str_replace( '\\', '/', substr( $class_name, strlen( __NAMESPACE__ ) + 1 ) ) . '.php';
		if ( is_readable( $file ) ) {
			require_once $file;
		}
	}
}
