<?php
/**
 * Redirect rules. WordPress core has no redirect store, so without this no redirect fix can land.
 *
 * Two kinds of rule:
 *
 * - exact: `/old-page` matches that path (and, when the rule has a query, that query).
 * - prefix: `/old-blog/*` matches `/old-blog` and everything under it. A target ending in `*` receives
 *   the rest of the path, so `/old-blog/*` to `/blog/*` sends `/old-blog/a/b` to `/blog/a/b`.
 *
 * Exact rules are found by an indexed hash; prefix rules are only queried on sites that have one. Rules
 * run on `wp` at priority 0, ahead of Rank Math's redirect module (`wp`, 11) and the per-post redirects
 * in SEOPress and The SEO Framework (`template_redirect`): a rule Orchly applied was asked for explicitly.
 *
 * @package Orchly
 */

namespace Orchly\Redirects;

use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Redirect store and runtime.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
 * phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- Table names are $wpdb->prefix plus a constant; values always go through prepare().
 */
final class Redirects {

	const STATUSES = array( 301, 302, 307, 308, 410 );

	/** Number of rules, so a site with none never queries the table. */
	const COUNT = 'orchly_redirect_count';

	/** Number of prefix rules, so a site with only exact rules never scans for prefixes. */
	const PREFIX_COUNT = 'orchly_redirect_prefix_count';

	/**
	 * Hook the redirect check when there is anything to check.
	 */
	public static function init(): void {
		if ( self::count() > 0 ) {
			add_action( 'wp', array( __CLASS__, 'maybe_redirect' ), 0 );
		}
	}

	/**
	 * Table name.
	 */
	public static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'orchly_redirects';
	}

	/**
	 * Rules on this site.
	 */
	public static function count(): int {
		return (int) get_option( self::COUNT, 0 );
	}

	/**
	 * `/old-page` for `https://www.example.com/Old-Page/`. Rules and requests meet in this form.
	 *
	 * @param string $url Full URL on this site, or a path.
	 * @return string|\WP_Error
	 */
	public static function normalize( string $url ) {
		$url = trim( $url );
		if ( '' === $url ) {
			return Util::error( 'orchly_invalid_redirect', 'A redirect needs a source URL or path.' );
		}
		$parts = wp_parse_url( $url );
		if ( ! is_array( $parts ) ) {
			return Util::error( 'orchly_invalid_redirect', sprintf( '"%s" is not a valid URL.', $url ) );
		}
		if ( ! empty( $parts['host'] ) && Util::bare_host( $parts['host'] ) !== Util::home_host() ) {
			return Util::error( 'orchly_foreign_url', sprintf( '%s is not on this site, so it cannot be redirected from here.', $url ) );
		}
		$path = isset( $parts['path'] ) && '' !== $parts['path'] ? $parts['path'] : '/';
		if ( '/' !== $path[0] ) {
			$path = '/' . $path;
		}
		$path = strtolower( rawurldecode( $path ) );
		if ( strlen( $path ) > 1 ) {
			$path = rtrim( $path, '/' );
		}
		if ( '' === $path ) {
			$path = '/';
		}
		return ! empty( $parts['query'] ) ? $path . '?' . $parts['query'] : $path;
	}

	/**
	 * The stored source for a change key: `/old` for an exact rule, `/old/*` for a prefix rule.
	 *
	 * @param string $key URL or path, ending in `*` for a prefix rule.
	 * @return string|\WP_Error
	 */
	public static function parse_source( string $key ) {
		$key    = trim( $key );
		$prefix = '' !== $key && '*' === substr( $key, -1 );
		if ( $prefix ) {
			$key = substr( $key, 0, -1 );
			if ( '' === $key ) {
				$key = '/';
			}
		}
		$path = self::normalize( $key );
		if ( is_wp_error( $path ) ) {
			return $path;
		}
		if ( false !== strpos( $path, '*' ) ) {
			return Util::error( 'orchly_invalid_redirect', 'Use * only at the end of a source, for a prefix redirect.' );
		}
		if ( ! $prefix ) {
			return $path;
		}
		if ( false !== strpos( $path, '?' ) ) {
			return Util::error( 'orchly_invalid_redirect', 'A prefix redirect cannot include a query string.' );
		}
		return ( '/' === $path ? '' : $path ) . '/*';
	}

	/**
	 * Whether a stored source is a prefix rule.
	 *
	 * @param string $source Stored source.
	 */
	public static function is_prefix( string $source ): bool {
		return '/*' === substr( $source, -2 );
	}

	/**
	 * The rule for a source, as the change log records it.
	 *
	 * @param string $source Stored source.
	 * @return array{source: string, target: string, status: int}|null
	 */
	public static function rule( string $source ): ?array {
		global $wpdb;
		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT source, target, status FROM ' . self::table() . ' WHERE source_hash = %s', md5( $source ) ), ARRAY_A );
		if ( ! is_array( $row ) ) {
			return null;
		}
		return array(
			'source' => (string) $row['source'],
			'target' => (string) $row['target'],
			'status' => (int) $row['status'],
		);
	}

	/**
	 * Check a rule without storing it.
	 *
	 * @param string $source Stored source, from parse_source().
	 * @param string $target URL or site path. Ignored for 410.
	 * @param int    $status HTTP status.
	 * @return array{source: string, target: string, status: int}|\WP_Error
	 */
	public static function validate( string $source, string $target, int $status ) {
		if ( ! in_array( $status, self::STATUSES, true ) ) {
			return Util::error( 'orchly_invalid_redirect', 'Redirect status must be 301, 302, 307, 308 or 410.' );
		}
		if ( 410 === $status ) {
			return array(
				'source' => $source,
				'target' => '',
				'status' => 410,
			);
		}

		$target = trim( $target );
		if ( '' === $target ) {
			return Util::error( 'orchly_invalid_redirect', 'A redirect needs a target.' );
		}
		$wildcard = '*' === substr( $target, -1 );
		$bare     = $wildcard ? substr( $target, 0, -1 ) : $target;
		if ( false !== strpos( $bare, '*' ) || ( $wildcard && ! self::is_prefix( $source ) ) ) {
			return Util::error( 'orchly_invalid_redirect', 'A target can end in * only when the source is a prefix rule ending in /*.' );
		}
		if ( '' !== $bare && '/' === $bare[0] && ( ! isset( $bare[1] ) || '/' !== $bare[1] ) ) {
			$bare = '/' . ltrim( $bare, '/' );
		} elseif ( filter_var( $bare, FILTER_VALIDATE_URL ) && preg_match( '#^https?://#i', $bare ) ) {
			$bare = esc_url_raw( $bare );
		} else {
			return Util::error( 'orchly_invalid_redirect', sprintf( '"%s" is not a valid redirect target.', $target ) );
		}
		$target = $bare . ( $wildcard ? '*' : '' );

		// Loops are only possible between URLs on this site; a foreign target cannot point back.
		$landing = self::normalize( $bare );
		if ( ! is_wp_error( $landing ) ) {
			$loop = self::loops( $source, $landing );
			if ( null !== $loop ) {
				return $loop;
			}
		}

		return array(
			'source' => $source,
			'target' => $target,
			'status' => $status,
		);
	}

	/**
	 * Would a rule from `$source` landing on `$landing` redirect forever?
	 *
	 * @param string $source  Stored source.
	 * @param string $landing Normalized target.
	 */
	private static function loops( string $source, string $landing ): ?\WP_Error {
		$landing_path = (string) strtok( $landing, '?' );
		if ( self::is_prefix( $source ) ) {
			$base = substr( $source, 0, -1 );
			if ( 0 === strpos( $landing_path . '/', $base ) ) {
				return Util::error( 'orchly_redirect_loop', sprintf( '%1$s lands inside %2$s, so it would redirect forever.', $landing_path, $source ) );
			}
			return null;
		}
		if ( $landing === $source || ( (string) strtok( $source, '?' ) === $landing_path && false === strpos( $source, '?' ) ) ) {
			return Util::error( 'orchly_redirect_loop', 'A page cannot redirect to itself.' );
		}
		$next = self::rule( $landing );
		if ( $next && 410 !== $next['status'] ) {
			$back = self::normalize( rtrim( $next['target'], '*' ) );
			if ( ! is_wp_error( $back ) && $back === $source ) {
				return Util::error( 'orchly_redirect_loop', sprintf( '%1$s already redirects back to %2$s, which would loop.', $landing, $source ) );
			}
		}
		return null;
	}

	/**
	 * Create or replace the rule for a source.
	 *
	 * @param string $source Stored source.
	 * @param string $target URL or site path.
	 * @param int    $status HTTP status.
	 * @return array{source: string, target: string, status: int}|\WP_Error
	 */
	public static function put( string $source, string $target, int $status ) {
		global $wpdb;
		$rule = self::validate( $source, $target, $status );
		if ( is_wp_error( $rule ) ) {
			return $rule;
		}
		$now = Util::now();
		if ( self::rule( $source ) ) {
			$wpdb->update(
				self::table(),
				array(
					'target'     => $rule['target'],
					'status'     => $rule['status'],
					'updated_at' => $now,
				),
				array( 'source_hash' => md5( $source ) )
			);
		} else {
			$wpdb->insert(
				self::table(),
				array(
					'source_hash' => md5( $source ),
					'source'      => $source,
					'target'      => $rule['target'],
					'status'      => $rule['status'],
					'match_type'  => self::is_prefix( $source ) ? 'prefix' : 'exact',
					'created_at'  => $now,
					'updated_at'  => $now,
				)
			);
		}
		self::refresh_counts();
		return $rule;
	}

	/**
	 * Remove a rule.
	 *
	 * @param string $source Stored source.
	 * @return bool Whether a rule was removed.
	 */
	public static function delete( string $source ): bool {
		global $wpdb;
		$deleted = (bool) $wpdb->delete( self::table(), array( 'source_hash' => md5( $source ) ) );
		self::refresh_counts();
		return $deleted;
	}

	/**
	 * Recount rules into the options init() and match() read.
	 */
	public static function refresh_counts(): void {
		global $wpdb;
		$table  = self::table();
		$exists = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) === $table;
		$counts = $exists ? $wpdb->get_row( "SELECT COUNT(*) AS total, SUM(match_type = 'prefix') AS prefix FROM $table", ARRAY_A ) : null;
		update_option( self::COUNT, is_array( $counts ) ? (int) $counts['total'] : 0, true );
		update_option( self::PREFIX_COUNT, is_array( $counts ) ? (int) $counts['prefix'] : 0, true );
	}

	/**
	 * A page of rules, newest first.
	 *
	 * @param int $per_page Rows per page.
	 * @param int $page     1-based page.
	 * @return array{items: array<int, array<string, mixed>>, total: int}
	 */
	public static function all( int $per_page = 50, int $page = 1 ): array {
		global $wpdb;
		$per_page = max( 1, min( 200, $per_page ) );
		$offset   = ( max( 1, $page ) - 1 ) * $per_page;
		$table    = self::table();
		$rows     = $wpdb->get_results( $wpdb->prepare( "SELECT source, target, status, match_type, hits, last_hit_at, created_at, updated_at FROM $table ORDER BY id DESC LIMIT %d OFFSET %d", $per_page, $offset ), ARRAY_A );
		$items    = array();
		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			$items[] = array(
				'source'      => (string) $row['source'],
				'target'      => (string) $row['target'],
				'status'      => (int) $row['status'],
				'match'       => (string) $row['match_type'],
				'hits'        => (int) $row['hits'],
				'last_hit_at' => Util::iso( $row['last_hit_at'] ),
				'created_at'  => Util::iso( $row['created_at'] ),
				'updated_at'  => Util::iso( $row['updated_at'] ),
			);
		}
		return array(
			'items' => $items,
			'total' => self::count(),
		);
	}

	/**
	 * The rule for a request, exact rules first, then the longest matching prefix.
	 *
	 * @param string $request Normalized request path and query.
	 * @return array{source: string, target: string, status: int, remainder: string}|null
	 */
	public static function match( string $request ): ?array {
		$path = (string) strtok( $request, '?' );
		$rule = self::rule( $request );
		if ( ! $rule && $path !== $request ) {
			$rule = self::rule( $path );
		}
		if ( $rule ) {
			return array_merge( $rule, array( 'remainder' => '' ) );
		}
		if ( (int) get_option( self::PREFIX_COUNT, 0 ) < 1 ) {
			return null;
		}

		global $wpdb;
		$rows = $wpdb->get_results( 'SELECT source, target, status FROM ' . self::table() . " WHERE match_type = 'prefix' ORDER BY CHAR_LENGTH(source) DESC LIMIT 1000", ARRAY_A );
		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			$base = substr( (string) $row['source'], 0, -1 );
			if ( 0 === strpos( rtrim( $path, '/' ) . '/', $base ) ) {
				return array(
					'source'    => (string) $row['source'],
					'target'    => (string) $row['target'],
					'status'    => (int) $row['status'],
					'remainder' => trim( (string) substr( rtrim( $path, '/' ) . '/', strlen( $base ) ), '/' ),
				);
			}
		}
		return null;
	}

	/**
	 * Redirect the current request when a rule matches.
	 */
	public static function maybe_redirect(): void {
		if ( is_admin() || wp_doing_ajax() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) || empty( $_SERVER['REQUEST_URI'] ) ) {
			return;
		}
		$request = self::normalize( wp_unslash( $_SERVER['REQUEST_URI'] ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Normalized and only compared.
		if ( is_wp_error( $request ) ) {
			return;
		}
		$rule = self::match( $request );
		if ( ! $rule ) {
			return;
		}

		global $wpdb;
		$wpdb->query( $wpdb->prepare( 'UPDATE ' . self::table() . ' SET hits = hits + 1, last_hit_at = %s WHERE source_hash = %s', Util::now(), md5( $rule['source'] ) ) );

		if ( 410 === $rule['status'] ) {
			global $wp_query;
			$wp_query->set_404();
			status_header( 410 );
			nocache_headers();
			return;
		}

		$target = $rule['target'];
		if ( '*' === substr( $target, -1 ) ) {
			$target = substr( $target, 0, -1 ) . $rule['remainder'];
		}
		if ( '' !== $target && '/' === $target[0] ) {
			$target = Util::origin() . $target;
		}
		$target = (string) apply_filters( 'orchly_redirect_target', $target, $rule );
		// wp_redirect, not wp_safe_redirect: a moved site legitimately redirects to another domain.
		wp_redirect( $target, $rule['status'], 'Orchly' ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect
		exit;
	}
}
