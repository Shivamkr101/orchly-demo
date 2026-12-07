<?php
/**
 * The outbox for tracked visits: recorded locally, sent to Orchly in batches, retried when Orchly is
 * unavailable.
 *
 * Sending each visit as it happened held a PHP worker for the HTTP call on every crawler hit, lost the
 * visit whenever Orchly was slow or down, and turned a crawler burst into a burst of outbound requests.
 * Now a visit costs one local insert. Where PHP can finish the response early (PHP-FPM, LiteSpeed) the
 * outbox is flushed right after the visitor has their page; elsewhere a WP-Cron event flushes it. Either
 * way one request carries up to BATCH visits, and one flush runs at a time across all workers.
 *
 * Bounded on purpose: visits hold visitor IPs, so they are kept at most two days, at most MAX_ROWS of
 * them, and dropped at once when Orchly is disconnected.
 *
 * @package Orchly
 */

namespace Orchly\Tracking;

use Orchly\Api\Client;
use Orchly\Settings;
use Orchly\Support\Lock;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Visit outbox.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
 * phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- Table names are $wpdb->prefix plus a constant; values always go through prepare(), ids are cast to integers.
 */
final class Queue {

	const CRON = 'orchly_flush_events';

	/** Visits per request to Orchly. */
	const BATCH = 200;

	/** Batches per flush, so one flush stays well inside a request's time limit. */
	const MAX_BATCHES = 10;

	/** Visits kept while Orchly is unreachable. The oldest go first. */
	const MAX_ROWS = 20000;

	/** Sends tried before a visit is dropped. */
	const MAX_ATTEMPTS = 5;

	const MAX_AGE = 2 * DAY_IN_SECONDS;

	/**
	 * A visit was queued on this request.
	 *
	 * @var bool
	 */
	private static $pending = false;

	/**
	 * Hooks.
	 */
	public static function init(): void {
		add_action( self::CRON, array( __CLASS__, 'flush' ) );
		add_action( 'shutdown', array( __CLASS__, 'on_shutdown' ), PHP_INT_MAX );
	}

	/**
	 * Table name.
	 */
	public static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'orchly_events';
	}

	/**
	 * Queue a visit.
	 *
	 * @param array<string, mixed> $event Visit.
	 */
	public static function push( array $event ): void {
		$event = apply_filters( 'orchly_tracking_event', $event );
		if ( ! is_array( $event ) ) {
			return;
		}
		$json = wp_json_encode( $event );
		if ( false === $json ) {
			return;
		}
		global $wpdb;
		$inserted = $wpdb->insert(
			self::table(),
			array(
				'created_at' => Util::now(),
				'attempts'   => 0,
				'payload'    => $json,
			)
		);
		if ( $inserted ) {
			self::$pending = true;
		}
	}

	/**
	 * After the request: send now if the visitor already has their response, otherwise leave it to cron.
	 */
	public static function on_shutdown(): void {
		if ( ! self::$pending ) {
			return;
		}
		self::$pending = false;
		if ( function_exists( 'fastcgi_finish_request' ) ) {
			fastcgi_finish_request();
			self::flush( 1 );
			return;
		}
		if ( function_exists( 'litespeed_finish_request' ) ) {
			litespeed_finish_request();
			self::flush( 1 );
			return;
		}
		self::schedule( 0 );
	}

	/**
	 * Schedule a flush unless one is already scheduled.
	 *
	 * @param int $delay Seconds from now.
	 */
	public static function schedule( int $delay ): void {
		if ( ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_single_event( time() + $delay, self::CRON );
		}
	}

	/**
	 * Send queued visits.
	 *
	 * @param int $max_batches Batches to send at most.
	 */
	public static function flush( $max_batches = self::MAX_BATCHES ): void {
		if ( ! Settings::is_connected() ) {
			self::clear();
			return;
		}
		if ( ! Lock::acquire( 'queue-flush', 0 ) ) {
			return;
		}
		global $wpdb;
		try {
			self::trim();
			$batches = max( 1, (int) $max_batches );
			for ( $i = 0; $i < $batches; $i++ ) {
				$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT id, payload FROM ' . self::table() . ' ORDER BY id LIMIT %d', self::BATCH ), ARRAY_A );
				if ( ! is_array( $rows ) || ! $rows ) {
					return;
				}
				$ids    = array();
				$events = array();
				foreach ( $rows as $row ) {
					$ids[]   = (int) $row['id'];
					$decoded = json_decode( (string) $row['payload'], true );
					if ( is_array( $decoded ) ) {
						$events[] = $decoded;
					}
				}
				$in = implode( ',', $ids );

				$code = $events ? Client::send_events( $events )['code'] : 200;
				// Delivered, or rejected as malformed (sending it again would fail the same way).
				if ( ( $code >= 200 && $code < 300 ) || in_array( $code, array( 400, 413, 422 ), true ) ) {
					$wpdb->query( 'DELETE FROM ' . self::table() . " WHERE id IN ($in)" ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Integer ids.
					if ( count( $rows ) < self::BATCH ) {
						return;
					}
					continue;
				}

				// Orchly down, rate limited, or refusing the key: keep them and try later.
				$wpdb->query( 'UPDATE ' . self::table() . " SET attempts = attempts + 1 WHERE id IN ($in)" ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Integer ids.
				$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . self::table() . ' WHERE attempts >= %d', self::MAX_ATTEMPTS ) );
				self::schedule( 5 * MINUTE_IN_SECONDS );
				return;
			}
			// More queued than one flush sends.
			self::schedule( 60 );
		} finally {
			Lock::release( 'queue-flush' );
		}
	}

	/**
	 * Visits waiting to be sent.
	 */
	public static function pending_count(): int {
		global $wpdb;
		$suppress = $wpdb->suppress_errors( true );
		$count    = (int) $wpdb->get_var( 'SELECT COUNT(*) FROM ' . self::table() );
		$wpdb->suppress_errors( $suppress );
		return $count;
	}

	/**
	 * Drop visits older than MAX_AGE. Runs daily.
	 */
	public static function prune(): void {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . self::table() . ' WHERE created_at < %s', gmdate( 'Y-m-d H:i:s', time() - self::MAX_AGE ) ) );
	}

	/**
	 * Drop every queued visit.
	 */
	public static function clear(): void {
		global $wpdb;
		$suppress = $wpdb->suppress_errors( true );
		$wpdb->query( 'DELETE FROM ' . self::table() );
		$wpdb->suppress_errors( $suppress );
	}

	/**
	 * Keep at most MAX_ROWS visits, dropping the oldest.
	 */
	private static function trim(): void {
		global $wpdb;
		$cutoff = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . self::table() . ' ORDER BY id DESC LIMIT 1 OFFSET %d', self::MAX_ROWS ) );
		if ( null !== $cutoff ) {
			$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . self::table() . ' WHERE id <= %d', (int) $cutoff ) );
		}
	}
}
