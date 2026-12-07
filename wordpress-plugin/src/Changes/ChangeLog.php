<?php
/**
 * The change log table: every change Orchly makes, with the value it replaced.
 *
 * One table for all of it: SEO fields, post content, robots.txt, redirects and publishes. Undo is the
 * one thing that makes granting write access reasonable, and it has to live here because only the site
 * can read the value it is about to overwrite.
 *
 * @package Orchly
 */

namespace Orchly\Changes;

use Orchly\Settings;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Change log storage.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
 * phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- Table names are $wpdb->prefix plus a constant; values always go through prepare().
 */
final class ChangeLog {

	/** Largest value returned in a list. Bigger values (post content) come back as truncated. */
	const LIST_VALUE_LIMIT = 4000;

	/** Rows deleted per statement when pruning, so a large log never holds a long lock. */
	const PRUNE_BATCH = 1000;

	/** An undo that has been "in progress" this long crashed; another request may take it over. */
	const STALE_CLAIM_SECONDS = 300;

	/**
	 * Table name.
	 */
	public static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'orchly_changes';
	}

	/**
	 * Record a change.
	 *
	 * @param array<string, mixed> $row `{kind, target_type, target_id?, target_key?, field, before, after, via, source?, actor?}`.
	 * @return int Change id.
	 */
	public static function log( array $row ): int {
		global $wpdb;
		$wpdb->insert(
			self::table(),
			array(
				'created_at'   => Util::now(),
				'kind'         => (string) $row['kind'],
				'target_type'  => (string) $row['target_type'],
				'target_id'    => isset( $row['target_id'] ) ? (int) $row['target_id'] : 0,
				'target_key'   => substr( isset( $row['target_key'] ) ? (string) $row['target_key'] : '', 0, 191 ),
				'field'        => substr( (string) $row['field'], 0, 60 ),
				'before_value' => self::encode( isset( $row['before'] ) ? $row['before'] : null ),
				'after_value'  => self::encode( isset( $row['after'] ) ? $row['after'] : null ),
				'via'          => substr( isset( $row['via'] ) ? (string) $row['via'] : '', 0, 20 ),
				'source'       => substr( isset( $row['source'] ) ? (string) $row['source'] : '', 0, 191 ),
				'actor'        => isset( $row['actor'] ) ? (string) $row['actor'] : 'orchly',
				'status'       => 'applied',
			)
		);
		return (int) $wpdb->insert_id;
	}

	/**
	 * One change, with `before` and `after` decoded.
	 *
	 * @param int $id Change id.
	 * @return array<string, mixed>|null
	 */
	public static function find( int $id ): ?array {
		global $wpdb;
		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . self::table() . ' WHERE id = %d', $id ), ARRAY_A );
		if ( ! is_array( $row ) ) {
			return null;
		}
		$row['id']        = (int) $row['id'];
		$row['target_id'] = (int) $row['target_id'];
		$row['before']    = self::decode( $row['before_value'] );
		$row['after']     = self::decode( $row['after_value'] );
		return $row;
	}

	/**
	 * Take an applied change for undo. False when another request is already undoing it.
	 *
	 * @param int $id Change id.
	 */
	public static function claim( int $id ): bool {
		global $wpdb;
		$stale   = gmdate( 'Y-m-d H:i:s', time() - self::STALE_CLAIM_SECONDS );
		$claimed = $wpdb->query(
			$wpdb->prepare(
				'UPDATE ' . self::table() . " SET status = 'reverting', reverted_at = %s WHERE id = %d AND ( status = 'applied' OR ( status = 'reverting' AND reverted_at < %s ) )",
				Util::now(),
				$id,
				$stale
			)
		);
		return 1 === $claimed;
	}

	/**
	 * Give a claimed change back when its undo failed.
	 *
	 * @param int $id Change id.
	 */
	public static function release( int $id ): void {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( 'UPDATE ' . self::table() . " SET status = 'applied', reverted_at = NULL WHERE id = %d AND status = 'reverting'", $id ) );
	}

	/**
	 * Mark a change undone.
	 *
	 * @param int    $id    Change id.
	 * @param string $actor Who undid it.
	 */
	public static function mark_reverted( int $id, string $actor ): void {
		global $wpdb;
		$wpdb->update(
			self::table(),
			array(
				'status'      => 'reverted',
				'reverted_at' => Util::now(),
				'actor'       => $actor,
			),
			array( 'id' => $id )
		);
	}

	/**
	 * Ids of changes logged under a source.
	 *
	 * @param string $source Source.
	 * @return int[]
	 */
	public static function ids_for_source( string $source ): array {
		global $wpdb;
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM ' . self::table() . ' WHERE source = %s ORDER BY id', $source ) ) );
	}

	/**
	 * Posts and pages Orchly created and updated on this site, one row per write. Undone writes do not count.
	 *
	 * @param int $days Days back.
	 * @return array{published: int, updated: int}
	 */
	public static function publish_counts( int $days ): array {
		global $wpdb;
		$rows   = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT field, COUNT(*) AS n FROM ' . self::table() . " WHERE kind = 'publish' AND field IN ('create', 'update') AND status <> 'reverted' AND created_at >= %s GROUP BY field",
				gmdate( 'Y-m-d H:i:s', time() - $days * DAY_IN_SECONDS )
			),
			ARRAY_A
		);
		$counts = array(
			'create' => 0,
			'update' => 0,
		);
		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			$counts[ $row['field'] ] = (int) $row['n'];
		}
		return array(
			'published' => $counts['create'],
			'updated'   => $counts['update'],
		);
	}

	/**
	 * A page of changes, newest first.
	 *
	 * @param array<string, mixed> $args `{page, per_page, target_type, target_id, kind}`.
	 * @return array{items: array<int, array<string, mixed>>, total: int, page: int, per_page: int}
	 */
	public static function query( array $args = array() ): array {
		global $wpdb;
		$table    = self::table();
		$per_page = ! empty( $args['per_page'] ) ? max( 1, min( 100, (int) $args['per_page'] ) ) : 20;
		$page     = ! empty( $args['page'] ) ? max( 1, (int) $args['page'] ) : 1;

		$where  = array( '1=1' );
		$params = array();
		if ( ! empty( $args['target_type'] ) ) {
			$where[]  = 'target_type = %s';
			$params[] = (string) $args['target_type'];
		}
		if ( ! empty( $args['target_id'] ) ) {
			$where[]  = 'target_id = %d';
			$params[] = (int) $args['target_id'];
		}
		if ( ! empty( $args['kind'] ) ) {
			$where[]  = 'kind = %s';
			$params[] = (string) $args['kind'];
		}
		$where_sql = implode( ' AND ', $where );
		$limit     = self::LIST_VALUE_LIMIT;

		$sql = "SELECT id, created_at, kind, target_type, target_id, target_key, field, via, source, actor, status, reverted_at,
				LEFT(before_value, $limit) AS before_value, CHAR_LENGTH(before_value) AS before_len,
				LEFT(after_value, $limit) AS after_value, CHAR_LENGTH(after_value) AS after_len
			FROM $table WHERE $where_sql ORDER BY id DESC LIMIT %d OFFSET %d";
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- The placeholders are in $sql.
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, array_merge( $params, array( $per_page, ( $page - 1 ) * $per_page ) ) ), ARRAY_A );
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- The placeholders are in $where_sql.
		$total = (int) $wpdb->get_var( $params ? $wpdb->prepare( "SELECT COUNT(*) FROM $table WHERE $where_sql", $params ) : "SELECT COUNT(*) FROM $table" );

		$items = array();
		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			$item = array(
				'id'          => (int) $row['id'],
				'created_at'  => Util::iso( $row['created_at'] ),
				'kind'        => $row['kind'],
				'field'       => $row['field'],
				'target_type' => $row['target_type'],
				'target_id'   => (int) $row['target_id'],
				'target_key'  => $row['target_key'],
				'via'         => $row['via'],
				'source'      => $row['source'],
				'actor'       => $row['actor'],
				// An undo in flight has not happened yet.
				'status'      => 'reverted' === $row['status'] ? 'reverted' : 'applied',
				'reverted_at' => 'reverted' === $row['status'] ? Util::iso( $row['reverted_at'] ) : null,
			);
			foreach ( array( 'before', 'after' ) as $side ) {
				$truncated                    = (int) $row[ $side . '_len' ] > $limit;
				$item[ $side ]                = $truncated ? null : self::decode( $row[ $side . '_value' ] );
				$item[ $side . '_truncated' ] = $truncated;
			}
			if ( 'post' === $row['target_type'] && (int) $row['target_id'] ) {
				$item['target_title'] = get_the_title( (int) $row['target_id'] );
				$item['target_url']   = get_permalink( (int) $row['target_id'] );
			}
			$items[] = $item;
		}

		return array(
			'items'    => $items,
			'total'    => $total,
			'page'     => $page,
			'per_page' => $per_page,
		);
	}

	/**
	 * Delete changes older than the retention period. Runs daily.
	 *
	 * @return int Rows deleted.
	 */
	public static function prune(): int {
		global $wpdb;
		$days = (int) apply_filters( 'orchly_change_retention_days', Settings::prefs()['retention_days'] );
		if ( $days <= 0 ) {
			return 0;
		}
		$cutoff = gmdate( 'Y-m-d H:i:s', time() - $days * DAY_IN_SECONDS );
		$total  = 0;
		do {
			$deleted = (int) $wpdb->query( $wpdb->prepare( 'DELETE FROM ' . self::table() . ' WHERE created_at < %s ORDER BY id LIMIT %d', $cutoff, self::PRUNE_BATCH ) );
			$total  += $deleted;
		} while ( self::PRUNE_BATCH === $deleted && $total < 100 * self::PRUNE_BATCH );
		return $total;
	}

	/**
	 * JSON for storage.
	 *
	 * @param mixed $value Value.
	 */
	private static function encode( $value ): ?string {
		if ( null === $value ) {
			return null;
		}
		$json = wp_json_encode( $value );
		return false === $json ? null : $json;
	}

	/**
	 * Stored JSON back to a value.
	 *
	 * @param string|null $value Stored JSON.
	 * @return mixed
	 */
	private static function decode( ?string $value ) {
		return null === $value ? null : json_decode( $value, true );
	}
}
