<?php
/**
 * Updates from Orchly rather than wordpress.org, with the package checked before it is installed.
 *
 * The plugin header's `Update URI: https://orchly.ai/wordpress` tells WordPress (5.8+) never to ask
 * wordpress.org about this plugin and to ask the `update_plugins_orchly.ai` filter instead, so an
 * unrelated wordpress.org plugin with the same slug can never replace it.
 *
 * Orchly publishes the SHA-256 of the package with the version. The download is refused unless it
 * matches, so a package altered in storage or in transit is never installed. (This checks the package
 * against what Orchly's API published over TLS; it does not defend against the API itself.)
 *
 * @package Orchly
 */

namespace Orchly\Updates;

use Orchly\Api\Client;

defined( 'ABSPATH' ) || exit;

/**
 * Update checks and package verification.
 */
final class Updater {

	const CACHE = 'orchly_update_info';

	/**
	 * Hooks.
	 */
	public static function init(): void {
		add_filter( 'update_plugins_orchly.ai', array( __CLASS__, 'update' ), 10, 3 );
		add_filter( 'plugins_api', array( __CLASS__, 'info' ), 20, 3 );
		add_filter( 'upgrader_pre_download', array( __CLASS__, 'verify_download' ), 10, 2 );
		add_action( 'upgrader_process_complete', array( __CLASS__, 'flush' ), 10, 0 );
	}

	/**
	 * The latest build Orchly offers, cached.
	 *
	 * @return array<string, mixed>|null `{version, download_url, sha256, requires, requires_php, tested, last_updated, sections}`.
	 */
	public static function remote(): ?array {
		$cached = get_transient( self::CACHE );
		if ( false !== $cached ) {
			return is_array( $cached ) && ! empty( $cached['version'] ) ? $cached : null;
		}
		$response = wp_remote_get(
			Client::base() . '/api/plugins/wordpress/version',
			array(
				'timeout' => 8,
				'headers' => array(
					'Accept'     => 'application/json',
					'User-Agent' => Client::user_agent(),
				),
			)
		);
		$info     = null;
		if ( ! is_wp_error( $response ) && 200 === (int) wp_remote_retrieve_response_code( $response ) ) {
			$data = json_decode( wp_remote_retrieve_body( $response ), true );
			if ( is_array( $data ) && ! empty( $data['version'] ) && ! empty( $data['download_url'] ) ) {
				$info = $data;
			}
		}
		// A failed check is retried in an hour rather than on every admin page load.
		set_transient( self::CACHE, $info ? $info : array(), $info ? 12 * HOUR_IN_SECONDS : HOUR_IN_SECONDS );
		return $info;
	}

	/**
	 * Update data for WordPress's update check.
	 *
	 * @param mixed  $update      Update data so far.
	 * @param mixed  $plugin_data Plugin headers.
	 * @param string $plugin_file Plugin basename.
	 * @return mixed
	 */
	public static function update( $update, $plugin_data, $plugin_file ) {
		if ( plugin_basename( ORCHLY_FILE ) !== $plugin_file ) {
			return $update;
		}
		$info = self::remote();
		if ( ! $info ) {
			return $update;
		}
		return array(
			'id'           => 'orchly.ai/wordpress',
			'slug'         => 'orchly',
			'version'      => (string) $info['version'],
			'url'          => 'https://orchly.ai',
			'package'      => (string) $info['download_url'],
			'tested'       => isset( $info['tested'] ) ? (string) $info['tested'] : '',
			'requires_php' => isset( $info['requires_php'] ) ? (string) $info['requires_php'] : '',
			'icons'        => array( 'svg' => ORCHLY_URL . 'assets/img/orchly-icon.svg' ),
		);
	}

	/**
	 * The "View details" modal on the Plugins screen.
	 *
	 * @param mixed  $result Result so far.
	 * @param string $action API action.
	 * @param mixed  $args   Arguments.
	 * @return mixed
	 */
	public static function info( $result, $action, $args ) {
		if ( 'plugin_information' !== $action || ! is_object( $args ) || empty( $args->slug ) || 'orchly' !== $args->slug ) {
			return $result;
		}
		$info = self::remote();
		if ( ! $info ) {
			return $result;
		}
		$sections = isset( $info['sections'] ) && is_array( $info['sections'] ) ? array_map( 'wp_kses_post', $info['sections'] ) : array();
		return (object) array(
			'name'          => 'Orchly AI',
			'slug'          => 'orchly',
			'version'       => (string) $info['version'],
			'author'        => '<a href="https://orchly.ai">Orchly</a>',
			'homepage'      => 'https://orchly.ai',
			'requires'      => isset( $info['requires'] ) ? (string) $info['requires'] : '',
			'tested'        => isset( $info['tested'] ) ? (string) $info['tested'] : '',
			'requires_php'  => isset( $info['requires_php'] ) ? (string) $info['requires_php'] : '',
			'last_updated'  => isset( $info['last_updated'] ) ? (string) $info['last_updated'] : '',
			'download_link' => (string) $info['download_url'],
			'sections'      => $sections,
		);
	}

	/**
	 * Download Orchly's package and refuse it unless its SHA-256 matches what Orchly published.
	 *
	 * @param mixed $reply   False to let WordPress download, or a result from an earlier filter.
	 * @param mixed $package Package URL.
	 * @return mixed Path to the verified file, an error, or `$reply` untouched for other packages.
	 */
	public static function verify_download( $reply, $package ) {
		if ( false !== $reply || ! is_string( $package ) ) {
			return $reply;
		}
		$info = self::remote();
		if ( ! $info || (string) $info['download_url'] !== $package ) {
			return $reply;
		}

		require_once ABSPATH . 'wp-admin/includes/file.php';
		$file = download_url( $package, 300 );
		if ( is_wp_error( $file ) ) {
			return $file;
		}
		$hash = (string) hash_file( 'sha256', $file );

		if ( ! self::matches( $info, $hash ) ) {
			// The published build can change after the version check was cached. Ask once more.
			self::flush();
			$fresh = self::remote();
			if ( ! $fresh || ! self::matches( $fresh, $hash ) ) {
				wp_delete_file( $file );
				return new \WP_Error(
					'orchly_package_mismatch',
					empty( $info['sha256'] )
						? __( 'Orchly did not publish a checksum for this update, so it was not installed.', 'orchly' )
						: __( 'The downloaded Orchly update does not match the checksum Orchly published, so it was not installed.', 'orchly' )
				);
			}
		}
		return $file;
	}

	/**
	 * Whether a file hash matches the published one.
	 *
	 * @param array<string, mixed> $info Version info.
	 * @param string               $hash SHA-256 of the file.
	 */
	private static function matches( array $info, string $hash ): bool {
		return ! empty( $info['sha256'] ) && is_string( $info['sha256'] ) && hash_equals( strtolower( $info['sha256'] ), $hash );
	}

	/**
	 * Forget the cached version check.
	 */
	public static function flush(): void {
		delete_transient( self::CACHE );
	}
}
