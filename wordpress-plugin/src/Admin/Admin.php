<?php
/**
 * The Orchly screen in wp-admin: connect, see what Orchly changed and undo it, choose what Orchly may do.
 *
 * The connection key field is always an editable input. In 3.x an unconfigured site showed a row of dots
 * instead of a field, so nobody could ever enter a key.
 *
 * @package Orchly
 */

namespace Orchly\Admin;

use Orchly\Api\Client;
use Orchly\Changes\ChangeLog;
use Orchly\Changes\Changes;
use Orchly\Seo\Detector;
use Orchly\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * Admin screens, form handlers and view helpers.
 */
final class Admin {

	const PAGE = 'orchly';

	const TABS = array( 'overview', 'changes', 'redirects', 'settings' );

	/**
	 * Hooks.
	 */
	public static function init(): void {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'assets' ) );
		add_action( 'admin_head', array( __CLASS__, 'menu_icon_style' ) );
		add_action( 'admin_notices', array( __CLASS__, 'notices' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( ORCHLY_FILE ), array( __CLASS__, 'action_links' ) );

		foreach ( array( 'connect', 'disconnect', 'recheck', 'save_settings', 'use_my_account', 'remove_redirect' ) as $action ) {
			add_action( 'admin_post_orchly_' . $action, array( __CLASS__, 'on_' . $action ) );
		}
		add_action( 'wp_ajax_orchly_undo', array( __CLASS__, 'on_undo' ) );
		add_action( 'wp_ajax_orchly_stats', array( __CLASS__, 'on_stats' ) );
	}

	/**
	 * Menu entry.
	 */
	public static function menu(): void {
		add_menu_page(
			__( 'Orchly AI', 'orchly' ),
			__( 'Orchly AI', 'orchly' ),
			'manage_options',
			self::PAGE,
			array( __CLASS__, 'render' ),
			ORCHLY_URL . 'assets/img/orchly-icon.svg',
			58.7
		);
	}

	/**
	 * Size the SVG menu icon like a dashicon.
	 */
	public static function menu_icon_style(): void {
		echo '<style>#adminmenu .toplevel_page_orchly .wp-menu-image img{width:18px;height:18px;padding:8px 0 0;opacity:1;border-radius:4px}</style>';
	}

	/**
	 * Styles and scripts for the Orchly screen only.
	 *
	 * @param string $hook Admin page hook.
	 */
	public static function assets( $hook ): void {
		if ( 'toplevel_page_' . self::PAGE !== $hook ) {
			return;
		}
		wp_enqueue_style( 'orchly-admin', ORCHLY_URL . 'assets/css/admin.css', array(), ORCHLY_VERSION );
		wp_enqueue_script( 'orchly-admin', ORCHLY_URL . 'assets/js/admin.js', array(), ORCHLY_VERSION, true );
		wp_localize_script(
			'orchly-admin',
			'orchlyAdmin',
			array(
				'ajaxUrl'    => admin_url( 'admin-ajax.php' ),
				'nonce'      => wp_create_nonce( 'orchly_undo' ),
				'statsNonce' => wp_create_nonce( 'orchly_stats' ),
				'i18n'       => array(
					'confirmUndo'     => __( 'Undo this change? The previous value goes back on the site.', 'orchly' ),
					'confirmConflict' => __( 'This was edited after Orchly changed it. Undo anyway and overwrite that edit?', 'orchly' ),
					'undone'          => __( 'Undone', 'orchly' ),
					'failed'          => __( 'Could not undo this change.', 'orchly' ),
					'working'         => __( 'Undoing…', 'orchly' ),
					'unavailable'     => __( 'Traffic numbers are not available right now. They will show up here once Orchly responds.', 'orchly' ),
					'bot'             => __( 'Bot', 'orchly' ),
					'human'           => __( 'Human', 'orchly' ),
					'botTip'          => __( 'Visits from AI crawlers such as GPTBot, ClaudeBot and PerplexityBot, counted by this site\'s server.', 'orchly' ),
					'humanTip'        => __( 'People who came to this site from an AI assistant such as ChatGPT, Perplexity, Claude, Gemini or Copilot.', 'orchly' ),
					'allPlatforms'    => __( 'All platforms', 'orchly' ),
					'others'          => __( 'Others', 'orchly' ),
					/* translators: %s: number of other AI platforms. */
					'othersSub'       => __( '%s more', 'orchly' ),
					'noTraffic'       => __( 'No AI traffic in the last 30 days yet.', 'orchly' ),
					'chartLabel'      => __( 'Daily bot and human visits from AI, last 30 days', 'orchly' ),
					/* translators: %s: how long ago the numbers were fetched, like "5 minutes ago". */
					'stale'           => __( 'Orchly did not respond, so these are the numbers from %s.', 'orchly' ),
				),
			)
		);
	}

	/**
	 * Notices on the Plugins screen and dashboard for things only an administrator can fix.
	 */
	public static function notices(): void {
		$screen = get_current_screen();
		if ( ! $screen || ! in_array( $screen->id, array( 'plugins', 'dashboard' ), true ) || ! current_user_can( 'manage_options' ) ) {
			return;
		}
		if ( ! Settings::has_key() ) {
			$message = __( 'Orchly is installed but not connected yet.', 'orchly' );
			$link    = __( 'Connect it', 'orchly' );
			$tone    = 'info';
		} elseif ( Settings::key_unreadable() ) {
			$message = __( "WordPress's security keys changed, so Orchly's saved connection key can no longer be read. Publishing, fixes and tracking are paused.", 'orchly' );
			$link    = __( 'Paste the key again', 'orchly' );
			$tone    = 'error';
		} else {
			return;
		}
		printf(
			'<div class="notice notice-%1$s"><p>%2$s <a href="%3$s">%4$s</a></p></div>',
			esc_attr( $tone ),
			esc_html( $message ),
			esc_url( self::url( 'settings' ) ),
			esc_html( $link )
		);
	}

	/**
	 * "Open" link on the Plugins screen.
	 *
	 * @param mixed $links Plugin row links.
	 * @return mixed
	 */
	public static function action_links( $links ) {
		if ( is_array( $links ) ) {
			array_unshift( $links, sprintf( '<a href="%s">%s</a>', esc_url( self::url() ), esc_html__( 'Open', 'orchly' ) ) );
		}
		return $links;
	}

	/**
	 * URL of a tab.
	 *
	 * @param string               $tab  Tab.
	 * @param array<string, mixed> $args Extra query args.
	 */
	public static function url( string $tab = 'overview', array $args = array() ): string {
		return add_query_arg(
			array_merge(
				array(
					'page' => self::PAGE,
					'tab'  => $tab,
				),
				$args
			),
			admin_url( 'admin.php' )
		);
	}

	/**
	 * Render the screen.
	 */
	public static function render(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You do not have permission to manage Orchly.', 'orchly' ) );
		}
		$tab = isset( $_GET['tab'] ) ? sanitize_key( wp_unslash( $_GET['tab'] ) ) : 'overview'; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		if ( ! in_array( $tab, self::TABS, true ) ) {
			$tab = 'overview';
		}
		$notice = self::take_notice();
		include ORCHLY_DIR . 'admin/views/layout.php';
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Form handlers
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Capability and nonce check for a form.
	 *
	 * @param string $action Nonce action.
	 */
	private static function guard( string $action ): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You do not have permission to manage Orchly.', 'orchly' ), 403 );
		}
		check_admin_referer( $action );
	}

	/**
	 * Redirect back to a tab.
	 *
	 * @param string $tab Tab.
	 */
	private static function back( string $tab ): void {
		wp_safe_redirect( self::url( $tab ) );
		exit;
	}

	/**
	 * Flash a notice to the next page view.
	 *
	 * @param string $type    success or error.
	 * @param string $message Message.
	 */
	private static function notice( string $type, string $message ): void {
		set_transient(
			'orchly_notice_' . get_current_user_id(),
			array(
				'type'    => $type,
				'message' => $message,
			),
			MINUTE_IN_SECONDS
		);
	}

	/**
	 * Read and clear the flashed notice.
	 *
	 * @return array{type: string, message: string}|null
	 */
	private static function take_notice(): ?array {
		$key    = 'orchly_notice_' . get_current_user_id();
		$notice = get_transient( $key );
		if ( false !== $notice ) {
			delete_transient( $key );
		}
		return is_array( $notice ) && isset( $notice['type'], $notice['message'] ) ? array(
			'type'    => (string) $notice['type'],
			'message' => (string) $notice['message'],
		) : null;
	}

	/**
	 * Tab a form asked to return to.
	 */
	private static function return_tab(): string {
		$tab = isset( $_POST['return_tab'] ) ? sanitize_key( wp_unslash( $_POST['return_tab'] ) ) : 'overview'; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Checked in guard().
		return in_array( $tab, self::TABS, true ) ? $tab : 'overview';
	}

	/**
	 * Save a key and handshake.
	 */
	public static function on_connect(): void {
		self::guard( 'orchly_connect' );
		$key = isset( $_POST['orchly_key'] ) ? trim( sanitize_text_field( wp_unslash( $_POST['orchly_key'] ) ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Checked in guard().

		if ( ! Settings::valid_key_format( $key ) ) {
			self::notice( 'error', __( 'That is not an Orchly WordPress key. Copy the key that starts with orchly_wp_ from Orchly, Settings, Integrations, WordPress.', 'orchly' ) );
			self::back( self::return_tab() );
		}

		if ( Settings::key() !== $key ) {
			// A different key can belong to a different workspace; forget what the old one established.
			delete_option( Settings::CONNECTION );
			delete_transient( 'orchly_stats' );
			Settings::set_key( $key );
		}
		Settings::update_connection( array( 'user_id' => get_current_user_id() ) );

		if ( Client::handshake() ) {
			$c = Settings::connection();
			/* translators: %s: Orchly workspace name. */
			self::notice( 'success', sprintf( __( 'Connected to %s.', 'orchly' ), '' !== $c['workspace_name'] ? $c['workspace_name'] : __( 'your Orchly workspace', 'orchly' ) ) );
		} else {
			self::notice( 'error', Settings::connection()['error'] );
		}
		self::back( 'overview' );
	}

	/**
	 * Forget the key.
	 */
	public static function on_disconnect(): void {
		self::guard( 'orchly_disconnect' );
		Settings::disconnect();
		self::notice( 'success', __( 'Disconnected. Changes Orchly already made stay in place. To revoke the key completely, also disconnect WordPress in Orchly.', 'orchly' ) );
		self::back( 'overview' );
	}

	/**
	 * Handshake again.
	 */
	public static function on_recheck(): void {
		self::guard( 'orchly_recheck' );
		if ( Client::handshake() ) {
			Client::stats( true );
			self::notice( 'success', __( 'Connection checked. Everything is working.', 'orchly' ) );
		} else {
			self::notice( 'error', Settings::connection()['error'] );
		}
		self::back( self::return_tab() );
	}

	/**
	 * Save preferences and permissions.
	 */
	public static function on_save_settings(): void {
		self::guard( 'orchly_save_settings' );
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- Checked in guard().
		$posted      = isset( $_POST['permissions'] ) && is_array( $_POST['permissions'] ) ? map_deep( wp_unslash( $_POST['permissions'] ), 'sanitize_text_field' ) : array();
		$permissions = array();
		foreach ( Settings::PERMISSIONS as $scope ) {
			$permissions[ $scope ] = ! empty( $posted[ $scope ] );
		}
		Settings::update_prefs(
			array(
				'track_bots'      => ! empty( $_POST['track_bots'] ),
				'track_referrals' => ! empty( $_POST['track_referrals'] ),
				'seo_output'      => ! empty( $_POST['seo_output'] ),
				'permissions'     => $permissions,
			)
		);
		// phpcs:enable

		if ( Settings::has_key() ) {
			// Capabilities depend on these settings, so tell Orchly straight away.
			Client::handshake();
		}
		self::notice( 'success', __( 'Settings saved.', 'orchly' ) );
		self::back( 'settings' );
	}

	/**
	 * Make Orchly act as the current administrator.
	 */
	public static function on_use_my_account(): void {
		self::guard( 'orchly_use_my_account' );
		Settings::update_connection( array( 'user_id' => get_current_user_id() ) );
		if ( Settings::has_key() ) {
			Client::handshake();
		}
		self::notice( 'success', __( 'Orchly now acts as your account.', 'orchly' ) );
		self::back( 'settings' );
	}

	/**
	 * Remove a redirect, through the change log so it can be undone.
	 */
	public static function on_remove_redirect(): void {
		self::guard( 'orchly_remove_redirect' );
		$source  = isset( $_POST['source'] ) ? sanitize_text_field( wp_unslash( $_POST['source'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Checked in guard().
		$results = Changes::apply(
			array(
				array(
					'field' => 'redirect',
					'key'   => $source,
					'value' => null,
				),
			),
			false,
			'wp-admin',
			'admin'
		);
		if ( ! empty( $results[0]['ok'] ) ) {
			self::notice( 'success', __( 'Redirect removed. You can undo this under Changes.', 'orchly' ) );
		} else {
			self::notice( 'error', isset( $results[0]['error']['message'] ) ? (string) $results[0]['error']['message'] : __( 'Could not remove the redirect.', 'orchly' ) );
		}
		self::back( 'redirects' );
	}

	/**
	 * Undo a change from the Changes table.
	 */
	public static function on_undo(): void {
		check_ajax_referer( 'orchly_undo', 'nonce' );
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json(
				array(
					'ok'    => false,
					'error' => array(
						'code'    => 'orchly_forbidden',
						'message' => __( 'You do not have permission to manage Orchly.', 'orchly' ),
					),
				),
				403
			);
		}
		$id    = isset( $_POST['id'] ) ? (int) $_POST['id'] : 0;
		$force = ! empty( $_POST['force'] );
		wp_send_json( Changes::revert( $id, $force, 'admin' ) );
	}

	/**
	 * The Overview's numbers, fetched by the screen after it renders.
	 */
	public static function on_stats(): void {
		check_ajax_referer( 'orchly_stats', 'nonce' );
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( null, 403 );
		}
		$payload = Client::stats( ! empty( $_POST['fresh'] ) );
		// Counted from this site's own change log, so they are exact and need nothing from Orchly.
		$payload['content'] = ChangeLog::publish_counts( 30 );
		wp_send_json_success( $payload );
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// View helpers
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Label for a change.
	 *
	 * @param string $kind  Change kind.
	 * @param string $field Change field.
	 */
	public static function change_label( string $kind, string $field ): string {
		$labels = array(
			'title'          => __( 'SEO title', 'orchly' ),
			'description'    => __( 'Meta description', 'orchly' ),
			'canonical'      => __( 'Canonical URL', 'orchly' ),
			'robots'         => __( 'Robots directives', 'orchly' ),
			'og_title'       => __( 'Social title', 'orchly' ),
			'og_description' => __( 'Social description', 'orchly' ),
			'og_image'       => __( 'Social image', 'orchly' ),
			'schema'         => __( 'Structured data', 'orchly' ),
			'content'        => __( 'Page content', 'orchly' ),
			'robots_txt'     => __( 'robots.txt', 'orchly' ),
			'redirect'       => __( 'Redirect', 'orchly' ),
			'create'         => __( 'Published', 'orchly' ),
			'update'         => __( 'Updated', 'orchly' ),
		);
		return isset( $labels[ $field ] ) ? $labels[ $field ] : $field;
	}

	/**
	 * Chip tone for a change kind.
	 *
	 * @param string $kind Change kind.
	 */
	public static function kind_tone( string $kind ): string {
		$tones = array(
			'seo'        => 'brand',
			'content'    => 'slate',
			'publish'    => 'green',
			'redirect'   => 'amber',
			'robots_txt' => 'amber',
		);
		return isset( $tones[ $kind ] ) ? $tones[ $kind ] : 'slate';
	}

	/**
	 * One short line describing a stored value.
	 *
	 * @param mixed  $value     Value.
	 * @param string $field     Field.
	 * @param bool   $truncated Value was too large to load.
	 * @param string $side      before or after.
	 */
	public static function preview( $value, string $field, bool $truncated = false, string $side = 'after' ): string {
		// A body edit (a link retargeted, a paragraph fixed) reads the same as plain text on both sides.
		if ( 'content' === $field ) {
			return 'before' === $side ? __( 'Previous body', 'orchly' ) : __( 'Edited body', 'orchly' );
		}
		if ( 'update' === $field ) {
			return self::update_summary( $value, $truncated );
		}
		if ( $truncated ) {
			return __( '(large value)', 'orchly' );
		}
		if ( null === $value ) {
			return 'redirect' === $field ? __( 'No redirect', 'orchly' ) : __( 'Not set', 'orchly' );
		}
		if ( 'redirect' === $field && is_array( $value ) && isset( $value['status'] ) ) {
			return 410 === (int) $value['status'] ? __( 'Gone (410)', 'orchly' ) : sprintf( '%d → %s', (int) $value['status'], isset( $value['target'] ) ? (string) $value['target'] : '' );
		}
		if ( 'schema' === $field && is_array( $value ) ) {
			$data  = json_decode( isset( $value['json'] ) ? (string) $value['json'] : '', true );
			$nodes = is_array( $data ) && isset( $data['@graph'] ) && is_array( $data['@graph'] ) ? $data['@graph'] : array( $data );
			$types = array();
			foreach ( $nodes as $node ) {
				if ( is_array( $node ) && isset( $node['@type'] ) ) {
					$types[] = is_array( $node['@type'] ) ? implode( '/', $node['@type'] ) : (string) $node['@type'];
				}
			}
			$replaces = isset( $value['mode'] ) && 'replace' === $value['mode'];
			return ( $types ? implode( ', ', $types ) : __( 'JSON-LD', 'orchly' ) ) . ( $replaces ? ' ' . __( '(replaces plugin schema)', 'orchly' ) : '' );
		}
		if ( is_array( $value ) ) {
			if ( isset( $value['title'] ) && is_string( $value['title'] ) ) {
				return $value['title'];
			}
			/* translators: %d: number of fields. */
			return sprintf( _n( '%d field', '%d fields', count( $value ), 'orchly' ), count( $value ) );
		}
		$text = trim( (string) preg_replace( '/\s+/', ' ', wp_strip_all_tags( is_scalar( $value ) ? (string) $value : '' ) ) );
		return strlen( $text ) > 90 ? substr( $text, 0, 87 ) . '…' : $text;
	}

	/**
	 * What a publish update changed, by name: "Status: publish", or "Body, Categories".
	 *
	 * @param mixed $snapshot  Field => value, as the change log stored it.
	 * @param bool  $truncated The snapshot was too large to load (it includes the body).
	 */
	private static function update_summary( $snapshot, bool $truncated ): string {
		if ( $truncated ) {
			return __( 'Several fields, including the body', 'orchly' );
		}
		if ( ! is_array( $snapshot ) || ! $snapshot ) {
			return __( 'Not set', 'orchly' );
		}
		$names = array(
			'title'          => __( 'Title', 'orchly' ),
			'content'        => __( 'Body', 'orchly' ),
			'excerpt'        => __( 'Excerpt', 'orchly' ),
			'slug'           => __( 'Slug', 'orchly' ),
			'status'         => __( 'Status', 'orchly' ),
			'date'           => __( 'Date', 'orchly' ),
			'author'         => __( 'Author', 'orchly' ),
			'parent'         => __( 'Parent', 'orchly' ),
			'featured_image' => __( 'Featured image', 'orchly' ),
		);
		$parts = array();
		foreach ( $snapshot as $key => $value ) {
			$key = (string) $key;
			if ( in_array( $key, array( 'status', 'title', 'slug' ), true ) && is_scalar( $value ) && 1 === count( $snapshot ) ) {
				$parts[] = $names[ $key ] . ': ' . $value;
			} elseif ( isset( $names[ $key ] ) ) {
				$parts[] = $names[ $key ];
			} elseif ( 0 === strpos( $key, 'terms:' ) ) {
				$taxonomy = get_taxonomy( substr( $key, 6 ) );
				$parts[]  = $taxonomy ? $taxonomy->label : substr( $key, 6 );
			} elseif ( 0 === strpos( $key, 'seo:' ) ) {
				$parts[] = self::change_label( 'seo', substr( $key, 4 ) );
			} else {
				$parts[] = substr( $key, (int) strpos( $key, ':' ) + 1 );
			}
		}
		$text = implode( ', ', $parts );
		return strlen( $text ) > 90 ? substr( $text, 0, 87 ) . '…' : $text;
	}

	/**
	 * "5 minutes ago".
	 *
	 * @param string|null $iso ISO 8601 UTC time.
	 */
	public static function ago( ?string $iso ): string {
		$time = $iso ? strtotime( $iso ) : false;
		if ( ! $time ) {
			return __( 'never', 'orchly' );
		}
		/* translators: %s: human time difference, like 5 minutes. */
		return sprintf( __( '%s ago', 'orchly' ), human_time_diff( $time, time() ) );
	}

	/**
	 * A percent-change chip.
	 *
	 * @param mixed $pct Percent change.
	 */
	public static function change_chip( $pct ): string {
		if ( null === $pct || ! is_numeric( $pct ) ) {
			return '';
		}
		$pct  = (int) round( (float) $pct );
		$tone = $pct > 0 ? 'green' : ( $pct < 0 ? 'rose' : 'slate' );
		return sprintf( '<span class="o-chip o-chip--%s">%s%s%%</span>', esc_attr( $tone ), $pct > 0 ? '+' : '', esc_html( (string) $pct ) );
	}

	/**
	 * Why SEO changes are unavailable, in words for the settings and overview screens, or null.
	 */
	public static function seo_blocked_reason(): ?string {
		$unsupported = Detector::unsupported();
		if ( $unsupported ) {
			/* translators: %s: SEO plugin name. */
			return sprintf( __( '%s is active. Orchly cannot write SEO tags through it without risking duplicate tags, so SEO changes are off while it is active.', 'orchly' ), $unsupported[0]['name'] );
		}
		if ( ! Settings::prefs()['seo_output'] ) {
			return __( 'SEO changes are turned off below.', 'orchly' );
		}
		if ( ! Settings::allows( 'seo' ) ) {
			return __( 'Orchly is not allowed to make SEO changes.', 'orchly' );
		}
		return null;
	}
}
