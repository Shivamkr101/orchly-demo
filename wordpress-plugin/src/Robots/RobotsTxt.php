<?php
/**
 * robots.txt override.
 *
 * WordPress serves a virtual robots.txt through the `robots_txt` filter, and several SEO plugins rewrite
 * it there (The SEO Framework and Rank Math at 10, AIOSEO at 10000, Yoast at 99999). Orchly's runs at
 * PHP_INT_MAX so an applied fix is what crawlers actually read.
 *
 * Two cases where no plugin can change robots.txt, reported to Orchly so it never offers the fix: a real
 * robots.txt file on disk (the web server serves it before WordPress loads), and a site installed in a
 * subdirectory (crawlers only read robots.txt at the domain root).
 *
 * @package Orchly
 */

namespace Orchly\Robots;

use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * robots.txt override.
 */
final class RobotsTxt {

	/** The override. Absent means WordPress (or the SEO plugin) decides. */
	const OPTION = 'orchly_robots_txt';

	/**
	 * Hooks.
	 */
	public static function init(): void {
		add_filter( 'robots_txt', array( __CLASS__, 'filter' ), PHP_INT_MAX );
	}

	/**
	 * The override, or null.
	 */
	public static function override(): ?string {
		$value = get_option( self::OPTION, false );
		return is_string( $value ) ? $value : null;
	}

	/**
	 * Replace robots.txt when an override is set.
	 *
	 * @param mixed $output Robots.txt built so far.
	 * @return mixed
	 */
	public static function filter( $output ) {
		$value = self::override();
		return null === $value ? $output : $value;
	}

	/**
	 * Set or remove the override.
	 *
	 * @param string|null $value Full robots.txt, or null to remove the override.
	 */
	public static function set( ?string $value ): void {
		if ( null === $value ) {
			delete_option( self::OPTION );
			return;
		}
		update_option( self::OPTION, $value, false );
	}

	/**
	 * A robots.txt file on disk.
	 */
	public static function physical_file(): bool {
		return file_exists( ABSPATH . 'robots.txt' );
	}

	/**
	 * Whether WordPress serves the robots.txt crawlers read.
	 */
	public static function available(): bool {
		$path = (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH );
		return '/' === $path && ! self::physical_file();
	}

	/**
	 * Validate an incoming robots.txt.
	 *
	 * @param mixed $value Incoming robots.txt.
	 * @return string|null|\WP_Error
	 */
	public static function sanitize( $value ) {
		if ( null === $value ) {
			return null;
		}
		if ( ! is_string( $value ) ) {
			return Util::error( 'orchly_invalid_value', 'robots_txt must be the full text of the file.' );
		}
		$text = str_replace( array( "\r\n", "\r", "\0" ), array( "\n", "\n", '' ), $value );
		if ( strlen( $text ) > 500000 ) {
			return Util::error( 'orchly_invalid_value', 'robots_txt is larger than 500 KB, which crawlers will not read.' );
		}
		return rtrim( $text ) . "\n";
	}
}
