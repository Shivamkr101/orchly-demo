<?php
/**
 * Authentication for every request Orchly makes to WordPress.
 *
 * One path. The request must carry a valid signature made with the key saved in WordPress (see
 * Support\Signature), on the site the key was connected on; it then runs as the administrator who
 * connected, so capability checks and kses behave exactly as they do for that person.
 *
 * Custom headers rather than `Authorization`, because a common Apache setup strips `Authorization`
 * before PHP sees it.
 *
 * @package Orchly
 */

namespace Orchly\Rest;

use Orchly\Settings;
use Orchly\Support\Signature;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Request authentication and permission gates.
 */
final class Auth {

	/**
	 * A permission callback: authenticate, then require at least one of the scopes, when given.
	 *
	 * @param string|string[]|null $scopes Permission scope, any of several, or none.
	 * @return callable
	 */
	public static function gate( $scopes = null ): callable {
		return static function ( \WP_REST_Request $request ) use ( $scopes ) {
			$authorized = self::authorize( $request );
			if ( true !== $authorized ) {
				return $authorized;
			}
			if ( null === $scopes ) {
				return true;
			}
			$scopes = (array) $scopes;
			foreach ( $scopes as $scope ) {
				if ( Settings::allows( $scope ) ) {
					return true;
				}
			}
			return Settings::not_allowed( (string) reset( $scopes ) );
		};
	}

	/**
	 * Authenticate a request from Orchly and act as the connected administrator.
	 *
	 * Also usable by add-ons as the permission callback of their own routes.
	 *
	 * @param \WP_REST_Request $request Request.
	 * @return true|\WP_Error
	 */
	public static function authorize( \WP_REST_Request $request ) {
		$key = Settings::key();
		if ( '' === $key ) {
			return Settings::key_unreadable()
				? Util::error( 'orchly_key_unreadable', "WordPress's security keys changed after Orchly was connected, so the saved connection key can no longer be read. An administrator needs to paste the key again under Orchly in WordPress.", 401 )
				: Util::error( 'orchly_not_connected', 'Orchly is installed on this site but no connection key is saved in WordPress.', 401 );
		}

		$query    = $request->get_query_params();
		$verified = Signature::verify(
			$key,
			(string) $request->get_header( 'x_orchly_timestamp' ),
			(string) $request->get_header( 'x_orchly_nonce' ),
			(string) $request->get_header( 'x_orchly_signature' ),
			$request->get_method(),
			$request->get_route(),
			is_array( $query ) ? $query : array(),
			(string) $request->get_body()
		);
		if ( true !== $verified ) {
			return $verified;
		}

		if ( ! Settings::site_matches() ) {
			return Util::error( 'orchly_site_mismatch', 'This key was connected on a different site address. Reconnect Orchly in WordPress on this site.', 409 );
		}

		$user_id = Settings::acting_user_id();
		$user    = $user_id ? get_userdata( $user_id ) : false;
		if ( ! $user ) {
			return Util::error( 'orchly_no_user', 'The WordPress user who connected Orchly no longer exists. An administrator needs to reconnect Orchly in WordPress.', 403 );
		}
		if ( ! user_can( $user, 'manage_options' ) ) {
			return Util::error( 'orchly_user_forbidden', 'The WordPress user who connected Orchly is no longer an administrator. An administrator needs to reconnect Orchly in WordPress.', 403 );
		}

		wp_set_current_user( $user_id );
		return true;
	}
}
