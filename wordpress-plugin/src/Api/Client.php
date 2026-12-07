<?php
/**
 * Calls from WordPress to Orchly: the handshake, the stats on the Orchly screen, and tracked visits.
 *
 * Every call is signed with the connection key (Support\Signature); the key itself is never sent.
 *
 * @package Orchly
 */

namespace Orchly\Api;

use Orchly\Content\Acf;
use Orchly\Content\Posts;
use Orchly\Redirects\Redirects;
use Orchly\Rest\Controller;
use Orchly\Robots\RobotsTxt;
use Orchly\Seo\Detector;
use Orchly\Seo\Output;
use Orchly\Settings;
use Orchly\Support\Signature;

defined( 'ABSPATH' ) || exit;

/**
 * Orchly API client.
 */
final class Client {

	const SEO_CAPABILITIES = array( 'seo.title', 'seo.description', 'seo.canonical', 'seo.robots', 'seo.og', 'seo.schema' );

	/**
	 * Hooks.
	 */
	public static function init(): void {
		add_action( 'admin_init', array( __CLASS__, 'handshake_if_due' ) );
	}

	/**
	 * Orchly's base URL, no trailing slash.
	 */
	public static function base(): string {
		return untrailingslashit( (string) ORCHLY_API_URL );
	}

	/**
	 * Where people open Orchly. Orchly reports it on the handshake.
	 */
	public static function app_url(): string {
		$c = Settings::connection();
		return '' !== $c['app_url'] ? $c['app_url'] : self::base();
	}

	/**
	 * User agent for every outgoing request.
	 */
	public static function user_agent(): string {
		return 'Orchly-WordPress/' . ORCHLY_VERSION . '; ' . home_url( '/' );
	}

	/**
	 * Daily: keep Orchly's picture of the site current.
	 */
	public static function daily(): void {
		if ( Settings::has_key() ) {
			self::handshake();
		}
	}

	/**
	 * Handshake on the first admin load after an upgrade carried a key over.
	 */
	public static function handshake_if_due(): void {
		if ( get_transient( 'orchly_handshake_due' ) && current_user_can( 'manage_options' ) ) {
			delete_transient( 'orchly_handshake_due' );
			self::handshake();
		}
	}

	/**
	 * A signed request to Orchly.
	 *
	 * @param string                    $method  HTTP method.
	 * @param string                    $path    Path on Orchly, starting with a slash.
	 * @param array<int|string, mixed>|null $body JSON body.
	 * @param int                       $timeout Seconds.
	 * @param array<string, string>     $query   Query parameters.
	 * @return array{code: int, data: array<mixed>|null, error: string|null} `code` is 0 when Orchly could not be reached.
	 */
	public static function request( string $method, string $path, ?array $body = null, int $timeout = 15, array $query = array() ): array {
		$key = Settings::key();
		if ( '' === $key ) {
			return array(
				'code'  => 0,
				'data'  => null,
				'error' => 'No readable connection key is saved.',
			);
		}

		$payload = null === $body ? '' : (string) wp_json_encode( $body );
		$url     = self::base() . $path;
		$pairs   = array();
		foreach ( $query as $name => $value ) {
			$pairs[] = rawurlencode( (string) $name ) . '=' . rawurlencode( (string) $value );
		}

		$args = array(
			'method'      => $method,
			'timeout'     => $timeout,
			// A redirect changes the path, and the signature covers the path, so one is always an error.
			'redirection' => 0,
			'headers'     => array_merge(
				array(
					'Accept'     => 'application/json',
					'User-Agent' => self::user_agent(),
				),
				Signature::headers( $key, $method, (string) wp_parse_url( $url, PHP_URL_PATH ), $query, $payload )
			),
		);
		if ( null !== $body ) {
			$args['headers']['Content-Type'] = 'application/json';
			$args['body']                    = $payload;
		}

		$response = wp_remote_request( $url . ( $pairs ? '?' . implode( '&', $pairs ) : '' ), $args );
		if ( is_wp_error( $response ) ) {
			return array(
				'code'  => 0,
				'data'  => null,
				'error' => $response->get_error_message(),
			);
		}
		$data = json_decode( wp_remote_retrieve_body( $response ), true );
		return array(
			'code'  => (int) wp_remote_retrieve_response_code( $response ),
			'data'  => is_array( $data ) ? $data : null,
			'error' => null,
		);
	}

	/**
	 * Tell Orchly what this site is and what this build can do; learn which workspace the key is for.
	 *
	 * @return bool Whether Orchly accepted the key.
	 */
	public static function handshake(): bool {
		if ( ! Settings::has_key() ) {
			return false;
		}
		$now = gmdate( 'c' );
		if ( Settings::key_unreadable() ) {
			Settings::update_connection(
				array(
					'checked_at' => $now,
					'error'      => "WordPress's security keys changed after Orchly was connected, so the saved key can no longer be read. Paste the key again.",
					'error_code' => 'key_unreadable',
				)
			);
			return false;
		}

		$response = self::request( 'POST', '/api/plugins/wordpress/handshake', self::status_payload(), 25 );
		$data     = $response['data'];

		if ( 200 === $response['code'] && is_array( $data ) && ! empty( $data['workspace']['id'] ) ) {
			$c = Settings::connection();
			Settings::update_connection(
				array(
					'workspace_id'   => (string) $data['workspace']['id'],
					'workspace_name' => isset( $data['workspace']['name'] ) ? (string) $data['workspace']['name'] : '',
					'site'           => Settings::current_site(),
					'connected_at'   => '' !== $c['connected_at'] ? $c['connected_at'] : $now,
					'checked_at'     => $now,
					'reachable'      => isset( $data['reachable'] ) ? (bool) $data['reachable'] : null,
					'reach_error'    => isset( $data['reach_error'] ) ? (string) $data['reach_error'] : '',
					'error'          => '',
					'error_code'     => '',
					'app_url'        => isset( $data['app_url'] ) ? esc_url_raw( (string) $data['app_url'] ) : '',
				)
			);
			if ( ! empty( $data['tracking'] ) && is_array( $data['tracking'] ) ) {
				update_option( Settings::RULES, self::clean_rules( $data['tracking'] ) );
			}
			delete_transient( 'orchly_stats' );
			return true;
		}

		$message = is_array( $data ) && isset( $data['error'] ) && is_string( $data['error'] ) ? $data['error'] : '';
		if ( 401 === $response['code'] ) {
			$code    = 'invalid_key';
			$message = '' !== $message ? $message : 'Orchly did not recognise this key. Copy it again from Orchly, or generate a new one.';
		} elseif ( 409 === $response['code'] ) {
			$code    = 'site_mismatch';
			$message = '' !== $message ? $message : 'This key is already connected to a different site.';
		} elseif ( 0 === $response['code'] ) {
			$code    = 'unreachable';
			$message = 'WordPress could not reach Orchly: ' . (string) $response['error'];
		} else {
			$code    = 'server';
			$message = sprintf( 'Orchly returned an error (HTTP %d). Try again in a minute.', $response['code'] ) . ( '' !== $message ? ' ' . $message : '' );
		}
		Settings::update_connection(
			array(
				'checked_at' => $now,
				'error'      => $message,
				'error_code' => $code,
			)
		);
		return false;
	}

	/**
	 * Tracking patterns from Orchly, bounded and normalized.
	 *
	 * @param array<string, mixed> $rules Patterns.
	 * @return array<string, string[]>
	 */
	private static function clean_rules( array $rules ): array {
		$out = array();
		foreach ( array( 'ua_tokens', 'referrer_hosts', 'referrer_contains', 'utm_sources' ) as $name ) {
			if ( empty( $rules[ $name ] ) || ! is_array( $rules[ $name ] ) ) {
				continue;
			}
			$list = array();
			foreach ( $rules[ $name ] as $item ) {
				$item = is_scalar( $item ) ? strtolower( trim( (string) $item ) ) : '';
				if ( '' !== $item && strlen( $item ) <= 100 ) {
					$list[] = $item;
				}
			}
			$out[ $name ] = array_slice( array_values( array_unique( $list ) ), 0, 500 );
		}
		return $out;
	}

	/**
	 * What Orchly may do on this site right now: what the site can take, narrowed by what the owner allows.
	 *
	 * @return string[]
	 */
	public static function capabilities(): array {
		$create = Settings::allows( 'create_content' );
		$edit   = Settings::allows( 'edit_content' );
		$caps   = array( 'content.read', 'revert' );

		if ( $create ) {
			$caps[] = 'content.create';
		}
		if ( $edit ) {
			$caps[] = 'content.update';
		}
		if ( $create || $edit ) {
			$caps[] = 'media.upload';
			$caps[] = 'taxonomies';
			if ( Settings::allows( 'publish_content' ) ) {
				$caps[] = 'content.publish';
			}
			if ( Acf::active() ) {
				$caps[] = 'content.acf';
			}
		}
		if ( Settings::allows( 'redirects' ) ) {
			$caps[] = 'redirects';
		}
		if ( Settings::allows( 'seo' ) && null === Output::blocked() ) {
			$caps = array_merge( $caps, self::SEO_CAPABILITIES );
		}
		if ( Settings::allows( 'robots_txt' ) && RobotsTxt::available() ) {
			$caps[] = 'robots_txt';
		}

		$filtered = apply_filters( 'orchly_capabilities', $caps );
		return is_array( $filtered ) ? array_values( array_unique( array_map( 'strval', $filtered ) ) ) : $caps;
	}

	/**
	 * Everything Orchly needs to know to offer only what this site can actually do.
	 *
	 * @return array<string, mixed>
	 */
	public static function status_payload(): array {
		$prefs      = Settings::prefs();
		$connection = Settings::connection();
		$user       = $connection['user_id'] ? get_userdata( $connection['user_id'] ) : false;

		$permissions = array();
		foreach ( Settings::PERMISSIONS as $scope ) {
			$permissions[ $scope ] = Settings::allows( $scope );
		}

		return array(
			'plugin_version'    => ORCHLY_VERSION,
			'api_version'       => ORCHLY_API_VERSION,
			'site_url'          => home_url( '/' ),
			'rest_url'          => get_rest_url( null, Controller::NS . '/' ),
			'admin_url'         => admin_url( 'admin.php?page=orchly' ),
			'wp_version'        => get_bloginfo( 'version' ),
			'php_version'       => PHP_VERSION,
			'multisite'         => is_multisite(),
			'locale'            => get_locale(),
			'timezone'          => wp_timezone_string(),
			'pretty_permalinks' => (bool) get_option( 'permalink_structure' ),
			'blog_public'       => (bool) get_option( 'blog_public' ),
			'seo_plugin'        => Detector::primary(),
			'seo_plugins'       => Detector::active(),
			'cache_plugin'      => self::detect_cache(),
			'acf'               => Acf::version(),
			'robots_txt'        => array(
				'available'     => RobotsTxt::available(),
				'physical_file' => RobotsTxt::physical_file(),
				'overridden'    => null !== RobotsTxt::override(),
			),
			'redirect_count'    => Redirects::count(),
			'tracking'          => array(
				'bots'      => $prefs['track_bots'],
				'referrals' => $prefs['track_referrals'],
			),
			'seo_output'        => $prefs['seo_output'],
			'permissions'       => $permissions,
			'retention_days'    => $prefs['retention_days'],
			'post_types'        => Posts::post_types(),
			'capabilities'      => self::capabilities(),
			'user'              => $user ? array(
				'id'   => (int) $user->ID,
				'name' => $user->display_name,
			) : null,
		);
	}

	/**
	 * A full-page cache serves pages without running PHP, so crawler visits to cached pages are
	 * invisible to server-side tracking. Reported so Orchly can say so rather than show low numbers.
	 */
	public static function detect_cache(): ?string {
		$checks = array(
			'wp-rocket'        => defined( 'WP_ROCKET_VERSION' ),
			'litespeed-cache'  => defined( 'LSCWP_V' ),
			'w3-total-cache'   => defined( 'W3TC' ),
			'wp-super-cache'   => defined( 'WPCACHEHOME' ) || function_exists( 'wp_cache_phase2' ),
			'wp-fastest-cache' => class_exists( 'WpFastestCache', false ),
			'sg-optimizer'     => defined( 'SG_OPTIMIZER_VERSION' ) || class_exists( 'SiteGround_Optimizer\\Loader\\Loader', false ),
			'breeze'           => defined( 'BREEZE_VERSION' ),
			'wp-engine'        => defined( 'WPE_APIKEY' ),
			'kinsta'           => defined( 'KINSTAMU_VERSION' ),
		);
		foreach ( $checks as $id => $present ) {
			if ( $present ) {
				return $id;
			}
		}
		return defined( 'WP_CACHE' ) && WP_CACHE ? 'unknown' : null;
	}

	/** Set for 30 seconds after a successful stats fetch. */
	const STATS_CACHE = 'orchly_stats';

	/** The last numbers Orchly returned, with when. */
	const STATS_LAST = 'orchly_stats_last';

	const STATS_CACHE_SECONDS = 30;

	/**
	 * AI traffic and publishing numbers for the Orchly screen.
	 *
	 * Fetched by the screen after it has rendered (Admin::on_stats), never while WordPress builds the
	 * page, so a slow Orchly cannot hold the admin up. A 30-second cache only absorbs repeated
	 * refreshes; it is too short to hide a new visit. The last good answer is kept, so when Orchly does
	 * not respond the screen shows those numbers, marked stale, instead of zeros.
	 *
	 * @param bool $fresh Skip the 30-second cache.
	 * @return array{stats: array<mixed>|null, fetched_at: string|null, stale: bool}
	 */
	public static function stats( bool $fresh = false ): array {
		$last = self::last_stats();
		if ( ! Settings::is_connected() ) {
			return array(
				'stats'      => null,
				'fetched_at' => null,
				'stale'      => false,
			);
		}
		if ( ! $fresh && null !== $last['stats'] && false !== get_transient( self::STATS_CACHE ) ) {
			return $last;
		}
		$response = self::request( 'GET', '/api/plugins/wordpress/stats', null, 8 );
		if ( 200 !== $response['code'] || ! is_array( $response['data'] ) ) {
			$last['stale'] = null !== $last['stats'];
			return $last;
		}
		$snapshot = array(
			'stats'      => $response['data'],
			'fetched_at' => gmdate( 'c' ),
			'stale'      => false,
		);
		update_option( self::STATS_LAST, $snapshot, false );
		set_transient( self::STATS_CACHE, 1, self::STATS_CACHE_SECONDS );
		return $snapshot;
	}

	/**
	 * The last numbers Orchly returned, without asking again. What the screen renders first.
	 *
	 * @return array{stats: array<mixed>|null, fetched_at: string|null, stale: bool}
	 */
	public static function last_stats(): array {
		$stored = get_option( self::STATS_LAST, array() );
		$stored = is_array( $stored ) ? $stored : array();
		return array(
			'stats'      => isset( $stored['stats'] ) && is_array( $stored['stats'] ) ? $stored['stats'] : null,
			'fetched_at' => ! empty( $stored['fetched_at'] ) ? (string) $stored['fetched_at'] : null,
			'stale'      => false,
		);
	}

	/**
	 * Send a batch of visits.
	 *
	 * @param array<int, array<string, mixed>> $events Visits.
	 * @return array{code: int, data: array<mixed>|null, error: string|null}
	 */
	public static function send_events( array $events ): array {
		return self::request( 'POST', '/api/ai-traffic/track', array_values( $events ), 10 );
	}
}
