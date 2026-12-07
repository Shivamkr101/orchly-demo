<?php
/**
 * Images: import by URL into the media library, once, and localize images in post content.
 *
 * @package Orchly
 */

namespace Orchly\Content;

use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Media import.
 */
final class Media {

	/** Where an imported image came from, so the same image is never imported twice. */
	const SOURCE_META = '_orchly_source_url';

	/** Images imported from one piece of content, at most. */
	const MAX_SIDELOAD = 30;

	const EXTENSIONS = array(
		'image/jpeg' => 'jpg',
		'image/png'  => 'png',
		'image/gif'  => 'gif',
		'image/webp' => 'webp',
		'image/avif' => 'avif',
	);

	/**
	 * Import an image by URL into the media library, once.
	 *
	 * @param string $url     Image URL.
	 * @param int    $post_id Post to attach it to.
	 * @param string $alt     Alt text.
	 * @param string $title   Attachment title.
	 * @return int|\WP_Error Attachment ID.
	 */
	public static function from_url( string $url, int $post_id = 0, string $alt = '', string $title = '' ) {
		$url = esc_url_raw( trim( $url ) );
		if ( '' === $url || ! preg_match( '#^https?://#i', $url ) ) {
			return Util::error( 'orchly_invalid_url', 'An image needs an absolute http or https URL.' );
		}

		$existing = get_posts(
			array(
				'post_type'        => 'attachment',
				'post_status'      => 'inherit',
				'meta_key'         => self::SOURCE_META, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'       => $url, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'fields'           => 'ids',
				'numberposts'      => 1,
				'suppress_filters' => true,
			)
		);
		if ( $existing ) {
			return (int) $existing[0];
		}

		// Not loaded on REST requests.
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		// download_url uses wp_safe_remote_get, so internal and private addresses are refused.
		$tmp = download_url( $url, 30 );
		if ( is_wp_error( $tmp ) ) {
			return Util::error( 'orchly_media_download', sprintf( 'Could not download %1$s (%2$s).', $url, $tmp->get_error_message() ) );
		}

		$mime = wp_get_image_mime( $tmp );
		if ( ! $mime || ! isset( self::EXTENSIONS[ $mime ] ) ) {
			wp_delete_file( $tmp );
			return Util::error( 'orchly_media_type', sprintf( '%s is not a JPEG, PNG, GIF, WebP or AVIF image.', $url ) );
		}

		$name = sanitize_file_name( wp_basename( (string) wp_parse_url( $url, PHP_URL_PATH ) ) );
		$name = (string) preg_replace( '/\.[^.]*$/', '', $name );
		$file = array(
			'name'     => ( '' !== $name ? $name : 'image' ) . '.' . self::EXTENSIONS[ $mime ],
			'tmp_name' => $tmp,
		);

		$attachment = media_handle_sideload( $file, $post_id, '' !== $title ? $title : null );
		if ( is_wp_error( $attachment ) ) {
			wp_delete_file( $tmp );
			return Util::error( 'orchly_media_upload', $attachment->get_error_message() );
		}

		update_post_meta( $attachment, self::SOURCE_META, wp_slash( $url ) );
		if ( '' !== $alt ) {
			update_post_meta( $attachment, '_wp_attachment_image_alt', wp_slash( sanitize_text_field( $alt ) ) );
		}
		return (int) $attachment;
	}

	/**
	 * Copy images hosted elsewhere into the media library and point the content at the copies.
	 *
	 * Content written in Orchly references images on Orchly's storage. Left hot-linked, the site's images
	 * would depend on an external host forever.
	 *
	 * @param int      $id       Post ID.
	 * @param string[] $warnings Collected problems.
	 */
	public static function sideload_into_post( int $id, array &$warnings ): void {
		$content = Posts::body( $id );
		if ( ! preg_match_all( '/<img\b[^>]*?\bsrc\s*=\s*(["\'])(.*?)\1/i', $content, $matches ) ) {
			return;
		}
		// Every image gets a local copy below; the replacement map says which URLs changed.
		$home_host = Util::home_host();
		$replace   = array();
		$count     = 0;

		foreach ( array_unique( $matches[2] ) as $raw ) {
			$url  = html_entity_decode( $raw, ENT_QUOTES );
			$host = wp_parse_url( $url, PHP_URL_HOST );
			if ( ! preg_match( '#^https?://#i', $url ) || ! is_string( $host ) || Util::bare_host( $host ) === $home_host ) {
				continue;
			}
			if ( ++$count > self::MAX_SIDELOAD ) {
				$warnings[] = sprintf( 'Only the first %d external images were imported.', self::MAX_SIDELOAD );
				break;
			}
			$attachment = self::from_url( $url, $id );
			if ( is_wp_error( $attachment ) ) {
				$warnings[] = sprintf( 'Kept the external image %1$s: %2$s', $url, $attachment->get_error_message() );
				continue;
			}
			$local = wp_get_attachment_url( $attachment );
			if ( $local ) {
				$replace[ $raw ] = $local;
				if ( $url !== $raw ) {
					$replace[ $url ] = $local;
				}
			}
		}

		$updated = self::link_image_blocks( $replace ? strtr( $content, $replace ) : $content );
		if ( $updated !== $content ) {
			wp_update_post(
				wp_slash(
					array(
						'ID'           => $id,
						'post_content' => $updated,
					)
				)
			);
		}
	}

	/**
	 * Tie image blocks to the media library items they show.
	 *
	 * An image block that only has a URL works, but the editor treats it as an external picture: no
	 * sizes, no replacing it from the library, no attachment details. WordPress saves a library image
	 * as `<!-- wp:image {"id":123} -->` with `class="wp-image-123"` on the <img>, so that is what
	 * image blocks pointing at an attachment on this site get.
	 *
	 * @param string $content Post content.
	 */
	public static function link_image_blocks( string $content ): string {
		if ( false === strpos( $content, '<!-- wp:image' ) ) {
			return $content;
		}
		$linked = preg_replace_callback(
			'#<!-- wp:image(?: (\{[^\n]*?\}))? -->(\s*<figure\b[^>]*>\s*<img\b)([^>]*?)\s*(/?>)#',
			static function ( array $m ): string {
				$attrs = '' !== $m[1] ? json_decode( $m[1], true ) : array();
				if ( ! is_array( $attrs ) || isset( $attrs['id'] ) || ! preg_match( '/\ssrc="([^"]+)"/', $m[3], $src ) ) {
					return $m[0];
				}
				$attachment = attachment_url_to_postid( html_entity_decode( $src[1], ENT_QUOTES ) );
				if ( ! $attachment ) {
					return $m[0];
				}
				$attrs['id'] = $attachment;
				$img         = preg_match( '/\sclass="/', $m[3] )
					? (string) preg_replace( '/\sclass="/', ' class="wp-image-' . $attachment . ' ', $m[3], 1 )
					: $m[3] . ' class="wp-image-' . $attachment . '"';
				return '<!-- wp:image ' . wp_json_encode( $attrs ) . ' -->' . $m[2] . $img . $m[4];
			},
			$content
		);
		return is_string( $linked ) ? $linked : $content;
	}
}
