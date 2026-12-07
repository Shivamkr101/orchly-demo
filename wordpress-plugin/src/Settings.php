<?php
/**
 * Every option the plugin stores, behind one class.
 *
 * @package Orchly
 */

namespace Orchly;

use Orchly\Support\Crypto;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Options: the key, the connection, preferences, permissions and tracking patterns.
 */
final class Settings {

	/** The connection key, encrypted. Same option name as 3.x. */
	const KEY = 'orchly_api_key';

	/** What the last handshake with Orchly established. */
	const CONNECTION = 'orchly_connection';

	/** Admin preferences: tracking, SEO output, retention and permissions. */
	const PREFS = 'orchly_settings';

	/** Bot and referrer patterns, refreshed from Orchly on every handshake. */
	const RULES = 'orchly_tracking_rules';

	/** Handshake errors that mean the connection does not work until a person acts. */
	const FATAL_ERRORS = array( 'invalid_key', 'site_mismatch', 'key_unreadable' );

	/** What a site owner can allow or refuse Orchly to do. */
	const PERMISSIONS = array( 'create_content', 'publish_content', 'edit_content', 'seo', 'redirects', 'robots_txt' );

	/** Change log retention choices, in days. 0 keeps everything. */
	const RETENTION_DAYS = array( 90, 180, 365, 730, 0 );

	const DEFAULT_RETENTION_DAYS = 365;

	/**
	 * Decrypted key for this request.
	 *
	 * @var string|null
	 */
	private static $key = null;

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Key
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * The connection key, or '' when none is saved or it cannot be decrypted.
	 */
	public static function key(): string {
		if ( null === self::$key ) {
			$stored    = get_option( self::KEY, '' );
			$plain     = is_string( $stored ) && '' !== $stored ? Crypto::decrypt( $stored ) : '';
			self::$key = null === $plain ? '' : trim( $plain );
		}
		return self::$key;
	}

	/**
	 * A key is saved. Does not decrypt it, so it is cheap enough for every page load.
	 */
	public static function has_key(): bool {
		$stored = get_option( self::KEY, '' );
		return is_string( $stored ) && '' !== $stored;
	}

	/**
	 * A key is saved but cannot be decrypted, because WordPress's security keys changed.
	 */
	public static function key_unreadable(): bool {
		return self::has_key() && '' === self::key();
	}

	/**
	 * Does this look like an Orchly WordPress key.
	 *
	 * @param string $key Candidate.
	 */
	public static function valid_key_format( string $key ): bool {
		return (bool) preg_match( '/^orchly_wp_[A-Za-z0-9_-]{20,128}$/', $key );
	}

	/**
	 * Save a key, encrypted.
	 *
	 * @param string $key Key.
	 */
	public static function set_key( string $key ): void {
		// Autoloaded: tracking checks for a connection on every page, and the value is encrypted.
		update_option( self::KEY, Crypto::encrypt( trim( $key ) ), true );
		self::$key = null;
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Connection
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * What the last handshake established.
	 *
	 * @return array{workspace_id: string, workspace_name: string, site: string, user_id: int, connected_at: string, checked_at: string, reachable: bool|null, reach_error: string, error: string, error_code: string, app_url: string}
	 */
	public static function connection(): array {
		$stored = get_option( self::CONNECTION, array() );
		$c      = wp_parse_args(
			is_array( $stored ) ? $stored : array(),
			array(
				'workspace_id'   => '',
				'workspace_name' => '',
				'site'           => '',
				'user_id'        => 0,
				'connected_at'   => '',
				'checked_at'     => '',
				'reachable'      => null,
				'reach_error'    => '',
				'error'          => '',
				'error_code'     => '',
				'app_url'        => '',
			)
		);
		return array(
			'workspace_id'   => (string) $c['workspace_id'],
			'workspace_name' => (string) $c['workspace_name'],
			'site'           => (string) $c['site'],
			'user_id'        => (int) $c['user_id'],
			'connected_at'   => (string) $c['connected_at'],
			'checked_at'     => (string) $c['checked_at'],
			'reachable'      => null === $c['reachable'] ? null : (bool) $c['reachable'],
			'reach_error'    => (string) $c['reach_error'],
			'error'          => (string) $c['error'],
			'error_code'     => (string) $c['error_code'],
			'app_url'        => (string) $c['app_url'],
		);
	}

	/**
	 * Overwrite connection fields.
	 *
	 * @param array<string, mixed> $patch Fields.
	 */
	public static function update_connection( array $patch ): void {
		update_option( self::CONNECTION, array_merge( self::connection(), $patch ), true );
	}

	/**
	 * Forget the key and everything the handshake learned. Content, SEO changes and redirects stay.
	 */
	public static function disconnect(): void {
		delete_option( self::KEY );
		delete_option( self::CONNECTION );
		delete_transient( Api\Client::STATS_CACHE );
		delete_option( Api\Client::STATS_LAST );
		self::$key = null;
		Tracking\Queue::clear();
	}

	/**
	 * A key is saved, Orchly accepted it, and nothing since says it stopped working.
	 */
	public static function is_connected(): bool {
		$c = self::connection();
		return self::has_key() && '' !== $c['workspace_id'] && ! in_array( $c['error_code'], self::FATAL_ERRORS, true );
	}

	/**
	 * The WordPress user Orchly acts as: whoever saved the key.
	 */
	public static function acting_user_id(): int {
		return self::connection()['user_id'];
	}

	/**
	 * `example.com/blog` for `https://www.example.com/blog/`. Used to notice a cloned site.
	 *
	 * @param string $url Any URL.
	 */
	public static function normalize_site( string $url ): string {
		$parts = wp_parse_url( $url );
		if ( ! is_array( $parts ) || empty( $parts['host'] ) ) {
			return '';
		}
		$path = isset( $parts['path'] ) ? rtrim( $parts['path'], '/' ) : '';
		$port = isset( $parts['port'] ) ? ':' . $parts['port'] : '';
		return Util::bare_host( $parts['host'] ) . $port . strtolower( $path );
	}

	/**
	 * This site, normalized.
	 */
	public static function current_site(): string {
		return self::normalize_site( home_url( '/' ) );
	}

	/**
	 * False on a staging copy that inherited the production key along with the database.
	 */
	public static function site_matches(): bool {
		$c = self::connection();
		return '' === $c['site'] || self::current_site() === $c['site'];
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Preferences and permissions
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Preferences with defaults filled in.
	 *
	 * @return array{track_bots: bool, track_referrals: bool, seo_output: bool, retention_days: int, permissions: array<string, bool>}
	 */
	public static function prefs(): array {
		$stored = get_option( self::PREFS, array() );
		$stored = is_array( $stored ) ? $stored : array();

		$permissions = array();
		foreach ( self::PERMISSIONS as $scope ) {
			$permissions[ $scope ] = ! isset( $stored['permissions'][ $scope ] ) || (bool) $stored['permissions'][ $scope ];
		}
		$retention = isset( $stored['retention_days'] ) ? (int) $stored['retention_days'] : self::DEFAULT_RETENTION_DAYS;

		return array(
			'track_bots'      => ! isset( $stored['track_bots'] ) || (bool) $stored['track_bots'],
			'track_referrals' => ! isset( $stored['track_referrals'] ) || (bool) $stored['track_referrals'],
			'seo_output'      => ! isset( $stored['seo_output'] ) || (bool) $stored['seo_output'],
			'retention_days'  => in_array( $retention, self::RETENTION_DAYS, true ) ? $retention : self::DEFAULT_RETENTION_DAYS,
			'permissions'     => $permissions,
		);
	}

	/**
	 * Change some preferences. Unknown keys are ignored.
	 *
	 * @param array<string, mixed> $patch Preferences.
	 */
	public static function update_prefs( array $patch ): void {
		$prefs = self::prefs();
		foreach ( array( 'track_bots', 'track_referrals', 'seo_output' ) as $flag ) {
			if ( array_key_exists( $flag, $patch ) ) {
				$prefs[ $flag ] = (bool) $patch[ $flag ];
			}
		}
		if ( isset( $patch['retention_days'] ) && in_array( (int) $patch['retention_days'], self::RETENTION_DAYS, true ) ) {
			$prefs['retention_days'] = (int) $patch['retention_days'];
		}
		if ( isset( $patch['permissions'] ) && is_array( $patch['permissions'] ) ) {
			foreach ( self::PERMISSIONS as $scope ) {
				if ( array_key_exists( $scope, $patch['permissions'] ) ) {
					$prefs['permissions'][ $scope ] = (bool) $patch['permissions'][ $scope ];
				}
			}
		}
		update_option( self::PREFS, $prefs );
	}

	/**
	 * Whether the site owner lets Orchly do something.
	 *
	 * @param string $scope One of PERMISSIONS.
	 */
	public static function allows( string $scope ): bool {
		$permissions = self::prefs()['permissions'];
		$allowed     = isset( $permissions[ $scope ] ) ? $permissions[ $scope ] : true;
		return (bool) apply_filters( 'orchly_permissions', $allowed, $scope );
	}

	/**
	 * The error for something the site owner switched off.
	 *
	 * @param string $scope One of PERMISSIONS.
	 */
	public static function not_allowed( string $scope ): \WP_Error {
		$names = array(
			'create_content'  => 'creating posts and pages',
			'publish_content' => 'publishing',
			'edit_content'    => 'editing existing posts and pages',
			'seo'             => 'SEO changes',
			'redirects'       => 'redirects',
			'robots_txt'      => 'robots.txt changes',
		);
		$name  = isset( $names[ $scope ] ) ? $names[ $scope ] : $scope;
		return Util::error(
			'orchly_not_allowed',
			sprintf( 'The site owner has turned off %s for Orchly. A WordPress administrator can turn it back on under Orchly, Settings.', $name ),
			403
		);
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Tracking patterns
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Detection patterns. Orchly sends fresh ones on every handshake; these are the fallback.
	 *
	 * @return array{ua_tokens: string[], referrer_hosts: string[], referrer_contains: string[], utm_sources: string[]}
	 */
	public static function rules(): array {
		$rules = array(
			'ua_tokens'         => array(
				'gptbot',
				'chatgpt-user',
				'oai-searchbot',
				'claudebot',
				'claude-web',
				'claude-searchbot',
				'claude-user',
				'anthropic-ai',
				'perplexitybot',
				'perplexity-user',
				'google-extended',
				'googleother',
				'storebot-google',
				'googlebot',
				'bingbot',
				'duckassistbot',
				'duckduckbot',
				'yandex',
				'bytespider',
				'ccbot',
				'amazonbot',
				'cohere-ai',
				'youbot',
				'meta-externalagent',
				'meta-webindexer',
				'facebookbot',
				'applebot',
				'xai-bot',
				'grokbot',
				'twitterbot',
				'mistralbot',
				'mistralai-user',
				'together-bot',
				'webzio-extended',
				'ai21bot',
			),
			'referrer_hosts'    => array(
				'chatgpt.com',
				'chat.openai.com',
				'perplexity.ai',
				'claude.ai',
				'gemini.google.com',
				'bard.google.com',
				'aistudio.google.com',
				'copilot.microsoft.com',
				'you.com',
				'poe.com',
				'phind.com',
				'kagi.com',
				'grok.x.ai',
				'duck.ai',
				'chat.mistral.ai',
				'character.ai',
				'jasper.ai',
				'copy.ai',
				'writesonic.com',
			),
			'referrer_contains' => array( 'bing.com/chat', 'bing.com/search', 'x.com/i/grok', 'huggingface.co/chat', 'duckduckgo.com' ),
			'utm_sources'       => array( 'chatgpt.com', 'chatgpt', 'openai', 'perplexity', 'claude', 'gemini', 'copilot' ),
		);

		$stored = get_option( self::RULES, array() );
		if ( is_array( $stored ) ) {
			foreach ( array_keys( $rules ) as $name ) {
				if ( ! empty( $stored[ $name ] ) && is_array( $stored[ $name ] ) ) {
					$rules[ $name ] = array_map( 'strval', $stored[ $name ] );
				}
			}
		}
		return $rules;
	}
}
