<?php
/**
 * AI traffic: crawler visits from the server, AI-referred people from the browser.
 *
 * Split on purpose. Crawlers do not run JavaScript, so they can only be seen server-side. People clicking
 * through from ChatGPT or Perplexity usually land on a page served from a page cache, where PHP never
 * runs, so they can only be seen by a script in the page. Each visitor type is counted by exactly one
 * path, which is what keeps them from being counted twice.
 *
 * Only candidates are recorded. Orchly makes the final call on what is an AI crawler or an AI referral,
 * and sends updated patterns on every handshake. Visits are queued (Tracking\Queue) and sent in batches,
 * so a visit never waits on Orchly.
 *
 * @package Orchly
 */

namespace Orchly\Tracking;

use Orchly\Settings;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Visit detection.
 */
final class Tracker {

	/** Referral beacons accepted per visitor IP per ten minutes. */
	const BEACON_LIMIT = 20;

	/**
	 * Hooks, only on a working connection on the site it was made on.
	 */
	public static function init(): void {
		if ( ! Settings::is_connected() || ! Settings::site_matches() ) {
			return;
		}
		$prefs = Settings::prefs();
		if ( $prefs['track_bots'] ) {
			add_action( 'shutdown', array( __CLASS__, 'track_crawler' ), 0 );
		}
		if ( $prefs['track_referrals'] ) {
			add_action( 'wp_footer', array( __CLASS__, 'print_beacon' ), 100 );
			add_action( 'wp_ajax_nopriv_orchly_track', array( __CLASS__, 'beacon' ) );
			add_action( 'wp_ajax_orchly_track', array( __CLASS__, 'beacon' ) );
		}
	}

	/**
	 * Record a crawler visit once the response is built, with its real status code.
	 */
	public static function track_crawler(): void {
		if ( is_admin() || wp_doing_cron() || wp_doing_ajax()
			|| ( defined( 'REST_REQUEST' ) && REST_REQUEST )
			|| ( defined( 'XMLRPC_REQUEST' ) && XMLRPC_REQUEST )
			|| ( defined( 'WP_CLI' ) && WP_CLI ) ) {
			return;
		}
		$method = isset( $_SERVER['REQUEST_METHOD'] ) ? strtoupper( sanitize_text_field( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) ) : 'GET';
		if ( 'GET' !== $method && 'HEAD' !== $method ) {
			return;
		}
		$agent = self::user_agent();
		if ( '' === $agent || ! self::is_candidate_crawler( $agent ) ) {
			return;
		}
		$uri  = isset( $_SERVER['REQUEST_URI'] ) ? sanitize_url( wp_unslash( $_SERVER['REQUEST_URI'] ) ) : '/'; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		$path = (string) wp_parse_url( $uri, PHP_URL_PATH );
		if ( '' === $path ) {
			$path = '/';
		}
		if ( preg_match( '#/(wp-login|wp-cron|xmlrpc)\.php$#', $path ) ) {
			return;
		}
		$status = http_response_code();

		Queue::push( self::event( Util::origin() . $path, $path, $agent, $status ? (int) $status : 200, self::referrer() ) );
	}

	/**
	 * Whether a user agent contains a known crawler token.
	 *
	 * @param string $agent User agent.
	 */
	private static function is_candidate_crawler( string $agent ): bool {
		$agent = strtolower( $agent );
		foreach ( Settings::rules()['ua_tokens'] as $token ) {
			if ( '' !== $token && false !== strpos( $agent, $token ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The referral script. Sends nothing unless the visitor arrived from an AI assistant, and at most
	 * once per page per tab.
	 */
	public static function print_beacon(): void {
		if ( is_admin() || is_feed() || is_robots() || is_embed() ) {
			return;
		}
		$rules  = Settings::rules();
		$config = array(
			'a' => admin_url( 'admin-ajax.php' ),
			'h' => $rules['referrer_hosts'],
			'c' => $rules['referrer_contains'],
			'u' => $rules['utm_sources'],
		);
		$script = '(function(c){try{var r=document.referrer||"",l=location,s=(new URL(l.href).searchParams.get("utm_source")||"").toLowerCase(),rh="",me=l.hostname.toLowerCase().replace(/^www\./,""),hit=false,i;'
			. 'try{rh=r?new URL(r).hostname.toLowerCase().replace(/^www\./,""):""}catch(e){}'
			. 'if(rh&&rh!==me){for(i=0;i<c.h.length;i++){var h=c.h[i];if(rh===h||rh.slice(-(h.length+1))==="."+h){hit=true;break}}'
			. 'if(!hit){var rl=r.toLowerCase();for(i=0;i<c.c.length;i++){if(rl.indexOf(c.c[i])>-1){hit=true;break}}}}'
			. 'if(!hit&&s){for(i=0;i<c.u.length;i++){if(s===c.u[i]||s.indexOf(c.u[i])>-1){hit=true;break}}}'
			. 'if(!hit)return;var k="orchly:"+l.pathname;try{if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,"1")}catch(e){}'
			. 'var d=new FormData();d.append("action","orchly_track");d.append("url",l.origin+l.pathname+(s?"?utm_source="+encodeURIComponent(s):""));d.append("referrer",r);'
			. 'if(!(navigator.sendBeacon&&navigator.sendBeacon(c.a,d))){fetch(c.a,{method:"POST",body:d,keepalive:true,credentials:"omit"})}'
			. '}catch(e){}})(' . wp_json_encode( $config, JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP ) . ');';

		if ( function_exists( 'wp_print_inline_script_tag' ) ) {
			wp_print_inline_script_tag( $script, array( 'id' => 'orchly-referrals' ) );
			return;
		}
		echo '<script id="orchly-referrals">' . $script . "</script>\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Constant script with JSON_HEX_TAG config.
	}

	/**
	 * The referral beacon. admin-ajax rather than REST: security plugins often block anonymous REST
	 * requests, and admin-ajax is never page-cached. Anonymous by design, so there is no nonce; the URL
	 * must be on this site and each visitor IP is rate limited.
	 */
	public static function beacon(): void {
		// phpcs:disable WordPress.Security.NonceVerification.Missing
		$url  = isset( $_POST['url'] ) ? esc_url_raw( wp_unslash( $_POST['url'] ) ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		$host = '' !== $url ? wp_parse_url( $url, PHP_URL_HOST ) : '';
		if ( ! is_string( $host ) || '' === $host || Util::bare_host( $host ) !== Util::home_host() ) {
			wp_send_json_error( null, 400 );
		}
		$agent = self::user_agent();
		if ( '' === $agent ) {
			wp_send_json_error( null, 400 );
		}

		$ip   = self::client_ip();
		$key  = 'orchly_b_' . md5( '' !== $ip ? $ip : 'none' );
		$hits = (int) get_transient( $key );
		if ( $hits >= self::BEACON_LIMIT ) {
			wp_send_json_error( null, 429 );
		}
		set_transient( $key, $hits + 1, 10 * MINUTE_IN_SECONDS );

		$referrer = isset( $_POST['referrer'] ) ? esc_url_raw( wp_unslash( $_POST['referrer'] ) ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		// phpcs:enable
		$path = (string) wp_parse_url( $url, PHP_URL_PATH );

		Queue::push( self::event( $url, '' !== $path ? $path : '/', $agent, 200, substr( $referrer, 0, 2048 ) ) );
		wp_send_json_success();
	}

	/**
	 * A visit in the shape Orchly's track endpoint reads.
	 *
	 * @param string $url      Page URL.
	 * @param string $path     Page path.
	 * @param string $agent    User agent.
	 * @param int    $status   HTTP status.
	 * @param string $referrer Referrer.
	 * @return array<string, mixed>
	 */
	private static function event( string $url, string $path, string $agent, int $status, string $referrer ): array {
		$event = array(
			'url'        => $url,
			'path'       => $path,
			'userAgent'  => $agent,
			'statusCode' => $status,
			'referrer'   => $referrer,
			'timestamp'  => gmdate( 'c' ),
		);
		$ip    = self::client_ip();
		if ( '' !== $ip ) {
			$event['ip'] = $ip;
		}
		$country = self::country();
		if ( '' !== $country ) {
			$event['country'] = $country;
		}
		return $event;
	}

	/**
	 * The visitor's user agent.
	 */
	private static function user_agent(): string {
		return isset( $_SERVER['HTTP_USER_AGENT'] ) ? substr( sanitize_text_field( wp_unslash( $_SERVER['HTTP_USER_AGENT'] ) ), 0, 1024 ) : '';
	}

	/**
	 * The referrer, when it is a web URL.
	 */
	private static function referrer(): string {
		$referrer = isset( $_SERVER['HTTP_REFERER'] ) ? esc_url_raw( wp_unslash( $_SERVER['HTTP_REFERER'] ) ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		return preg_match( '#^https?://#i', $referrer ) ? substr( $referrer, 0, 2048 ) : '';
	}

	/**
	 * The visitor's public IP, preferring what a CDN or proxy in front of the site reports.
	 */
	private static function client_ip(): string {
		$candidates = array();
		foreach ( array( 'HTTP_CF_CONNECTING_IP', 'HTTP_TRUE_CLIENT_IP', 'HTTP_X_REAL_IP' ) as $header ) {
			if ( ! empty( $_SERVER[ $header ] ) ) {
				$candidates[] = sanitize_text_field( wp_unslash( $_SERVER[ $header ] ) );
			}
		}
		if ( ! empty( $_SERVER['HTTP_X_FORWARDED_FOR'] ) ) {
			$forwarded    = explode( ',', sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_FORWARDED_FOR'] ) ) );
			$candidates[] = trim( $forwarded[0] );
		}
		$remote       = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
		$candidates[] = $remote;

		foreach ( $candidates as $ip ) {
			if ( filter_var( $ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE ) ) {
				return $ip;
			}
		}
		return filter_var( $remote, FILTER_VALIDATE_IP ) ? $remote : '';
	}

	/**
	 * Country code from a CDN header, when one is in front of the site.
	 */
	private static function country(): string {
		foreach ( array( 'HTTP_CF_IPCOUNTRY', 'HTTP_CLOUDFRONT_VIEWER_COUNTRY', 'HTTP_X_COUNTRY_CODE' ) as $header ) {
			if ( empty( $_SERVER[ $header ] ) ) {
				continue;
			}
			$code = strtoupper( substr( (string) preg_replace( '/[^A-Za-z]/', '', sanitize_text_field( wp_unslash( $_SERVER[ $header ] ) ) ), 0, 2 ) );
			if ( 2 === strlen( $code ) && 'XX' !== $code && 'T1' !== $code ) {
				return $code;
			}
		}
		return '';
	}
}
