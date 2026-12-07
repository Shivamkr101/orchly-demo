<?php
/**
 * The REST API Orchly calls: `/wp-json/orchly/v2/...`.
 *
 * @package Orchly
 */

namespace Orchly\Rest;

use Orchly\Api\Client;
use Orchly\Changes\ChangeLog;
use Orchly\Changes\Changes;
use Orchly\Content\Media;
use Orchly\Content\Posts;
use Orchly\Redirects\Redirects;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Routes and their handlers.
 */
final class Controller {

	const NS = 'orchly/v2';

	/**
	 * Register routes when the REST API starts.
	 */
	public static function init(): void {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	/**
	 * Every route: path => list of [methods, handler, permission scope].
	 */
	public static function routes(): void {
		$routes = array(
			'/status'              => array( array( 'GET', 'status', null ) ),
			'/content/resolve'     => array( array( 'GET', 'resolve', null ) ),
			'/content'             => array( array( 'POST', 'create', 'create_content' ) ),
			'/content/(?P<id>\d+)' => array(
				array( 'GET', 'read', null ),
				array( 'POST, PUT, PATCH', 'update', 'edit_content' ),
			),
			'/media'               => array( array( 'POST', 'media', array( 'create_content', 'edit_content' ) ) ),
			'/terms'               => array( array( 'GET', 'terms', null ) ),
			'/authors'             => array( array( 'GET', 'authors', null ) ),
			'/post-types'          => array( array( 'GET', 'post_types', null ) ),
			'/changes'             => array(
				array( 'GET', 'list_changes', null ),
				array( 'POST', 'apply_changes', null ),
			),
			'/changes/revert'      => array( array( 'POST', 'revert_changes', null ) ),
			'/redirects'           => array( array( 'GET', 'redirects', null ) ),
		);

		foreach ( $routes as $path => $endpoints ) {
			$args = array();
			foreach ( $endpoints as $endpoint ) {
				$args[] = array(
					'methods'             => $endpoint[0],
					'callback'            => self::handler( $endpoint[1] ),
					'permission_callback' => Auth::gate( $endpoint[2] ),
				);
			}
			register_rest_route( self::NS, $path, $args );
		}

		do_action( 'orchly_rest_routes', self::NS, array( Auth::class, 'authorize' ) );
	}

	/**
	 * Uniform responses: every failure carries a status, nothing escapes as a fatal error page, and no
	 * cache in front of the site keeps a copy.
	 *
	 * @param string $name Handler suffix.
	 */
	private static function handler( string $name ): callable {
		return static function ( \WP_REST_Request $request ) use ( $name ) {
			try {
				$result = call_user_func( array( __CLASS__, 'on_' . $name ), $request );
			} catch ( \Throwable $e ) {
				return Util::error( 'orchly_internal', 'WordPress hit an error handling this request: ' . $e->getMessage(), 500 );
			}
			if ( is_wp_error( $result ) ) {
				$data = $result->get_error_data();
				if ( ! is_array( $data ) || empty( $data['status'] ) ) {
					$result->add_data( array( 'status' => 400 ) );
				}
				return $result;
			}
			$response = rest_ensure_response( $result );
			$response->header( 'Cache-Control', 'no-store, private' );
			return $response;
		};
	}

	/**
	 * Comma-separated `include` values.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return string[]
	 */
	private static function includes( \WP_REST_Request $request ): array {
		return array_map( 'trim', explode( ',', (string) $request->get_param( 'include' ) ) );
	}

	/**
	 * JSON body as an array; empty when the body is missing or not a JSON object.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>
	 */
	private static function body( \WP_REST_Request $request ): array {
		$body = $request->get_json_params();
		return is_array( $body ) ? $body : array();
	}

	/**
	 * GET /status.
	 *
	 * @return array<string, mixed>
	 */
	public static function on_status(): array {
		return Client::status_payload();
	}

	/**
	 * GET /content/resolve?url=.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_resolve( \WP_REST_Request $request ) {
		$id = Posts::resolve_url( (string) $request->get_param( 'url' ) );
		return is_wp_error( $id ) ? $id : Posts::get( $id, self::includes( $request ) );
	}

	/**
	 * GET /content/{id}.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_read( \WP_REST_Request $request ) {
		return Posts::get( (int) $request['id'], self::includes( $request ) );
	}

	/**
	 * POST /content.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_create( \WP_REST_Request $request ) {
		return Posts::create( self::body( $request ) );
	}

	/**
	 * POST /content/{id}.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_update( \WP_REST_Request $request ) {
		return Posts::update( (int) $request['id'], self::body( $request ) );
	}

	/**
	 * POST /media.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_media( \WP_REST_Request $request ) {
		$body = self::body( $request );
		if ( ! $body || empty( $body['url'] ) || ! is_string( $body['url'] ) ) {
			return Util::error( 'orchly_invalid_body', 'Send {"url": "..."} with the image to import.' );
		}
		$id = Media::from_url(
			$body['url'],
			isset( $body['post_id'] ) ? (int) $body['post_id'] : 0,
			isset( $body['alt'] ) ? (string) $body['alt'] : '',
			isset( $body['title'] ) ? (string) $body['title'] : ''
		);
		return is_wp_error( $id ) ? $id : array(
			'id'  => $id,
			'url' => wp_get_attachment_url( $id ),
		);
	}

	/**
	 * GET /terms.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<int, array<string, mixed>>|\WP_Error
	 */
	public static function on_terms( \WP_REST_Request $request ) {
		$taxonomy = sanitize_key( (string) $request->get_param( 'taxonomy' ) );
		return Posts::terms(
			'' !== $taxonomy ? $taxonomy : 'category',
			sanitize_text_field( (string) $request->get_param( 'search' ) ),
			$request->get_param( 'per_page' ) ? (int) $request->get_param( 'per_page' ) : 100
		);
	}

	/**
	 * GET /authors.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<int, array<string, mixed>>
	 */
	public static function on_authors( \WP_REST_Request $request ): array {
		return Posts::authors( sanitize_text_field( (string) $request->get_param( 'search' ) ) );
	}

	/**
	 * GET /post-types.
	 *
	 * @return array<int, array<string, mixed>>
	 */
	public static function on_post_types(): array {
		return Posts::post_types();
	}

	/**
	 * POST /changes.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_apply_changes( \WP_REST_Request $request ) {
		$body = self::body( $request );
		if ( ! $body || ! isset( $body['changes'] ) || ! is_array( $body['changes'] ) || ! $body['changes'] ) {
			return Util::error( 'orchly_invalid_body', 'Send {"changes": [...]} with at least one change.' );
		}
		if ( count( $body['changes'] ) > Changes::MAX_BATCH ) {
			return Util::error( 'orchly_too_many', sprintf( 'Send at most %d changes per request.', Changes::MAX_BATCH ) );
		}
		return array(
			'results' => Changes::apply(
				array_values( $body['changes'] ),
				! empty( $body['dry_run'] ),
				isset( $body['source'] ) ? substr( sanitize_text_field( (string) $body['source'] ), 0, 120 ) : '',
				'orchly',
				isset( $body['request_id'] ) ? substr( sanitize_text_field( (string) $body['request_id'] ), 0, 64 ) : ''
			),
		);
	}

	/**
	 * POST /changes/revert.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function on_revert_changes( \WP_REST_Request $request ) {
		$body = self::body( $request );
		if ( ! $body || empty( $body['ids'] ) || ! is_array( $body['ids'] ) ) {
			return Util::error( 'orchly_invalid_body', 'Send {"ids": [...]} with the changes to undo.' );
		}
		if ( count( $body['ids'] ) > Changes::MAX_BATCH ) {
			return Util::error( 'orchly_too_many', sprintf( 'Undo at most %d changes per request.', Changes::MAX_BATCH ) );
		}
		$force = ! empty( $body['force'] );
		// Newest first, so undoing several changes to the same value lands on the oldest original.
		$ids = array_map( 'intval', $body['ids'] );
		rsort( $ids );
		$results = array();
		foreach ( $ids as $id ) {
			$results[] = Changes::revert( $id, $force, 'orchly' );
		}
		return array( 'results' => $results );
	}

	/**
	 * GET /changes.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>
	 */
	public static function on_list_changes( \WP_REST_Request $request ): array {
		return ChangeLog::query(
			array(
				'page'        => (int) $request->get_param( 'page' ),
				'per_page'    => (int) $request->get_param( 'per_page' ),
				'target_type' => sanitize_key( (string) $request->get_param( 'target_type' ) ),
				'target_id'   => (int) $request->get_param( 'target_id' ),
				'kind'        => sanitize_key( (string) $request->get_param( 'kind' ) ),
			)
		);
	}

	/**
	 * GET /redirects.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return array<string, mixed>
	 */
	public static function on_redirects( \WP_REST_Request $request ): array {
		return Redirects::all(
			$request->get_param( 'per_page' ) ? (int) $request->get_param( 'per_page' ) : 50,
			$request->get_param( 'page' ) ? (int) $request->get_param( 'page' ) : 1
		);
	}
}
