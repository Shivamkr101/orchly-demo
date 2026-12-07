<?php
/**
 * Posts, pages and custom post types: find by URL, read, create, update, and snapshots for undo.
 *
 * Every write runs as the administrator who connected Orchly (Rest\Auth), so posts get a real author,
 * capability checks mean what they say, and content is not stripped by kses the way it is for a request
 * with no user.
 *
 * Updates only touch fields that were sent. The 3.x plugin gave `categories` and `tags` a default of an
 * empty array, so every content update silently wiped a post's taxonomy.
 *
 * @package Orchly
 */

namespace Orchly\Content;

use Orchly\Changes\ChangeLog;
use Orchly\Seo\Detector;
use Orchly\Seo\Overrides;
use Orchly\Settings;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

/**
 * Post reads and writes.
 */
final class Posts {

	/** Orchly's id for the document a post came from. Makes a retried create return the same post. */
	const SOURCE_META = '_orchly_source_id';

	/** Statuses a post can be found, edited and saved in. */
	const STATUSES = array( 'draft', 'publish', 'pending', 'private', 'future' );

	/** Statuses that put content in front of visitors, which the publish permission governs. */
	const PUBLISHING_STATUSES = array( 'publish', 'future', 'private' );

	/** Post columns an update can change, and their names in the API and in snapshots. */
	const CORE_KEYS = array(
		'post_title'    => 'title',
		'post_content'  => 'content',
		'post_excerpt'  => 'excerpt',
		'post_name'     => 'slug',
		'post_status'   => 'status',
		'post_date_gmt' => 'date',
		'post_author'   => 'author',
		'post_parent'   => 'parent',
	);

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Reading
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Public post types Orchly can write, with the taxonomies each uses.
	 *
	 * @return array<int, array<string, mixed>>
	 */
	public static function post_types(): array {
		$out = array();
		foreach ( get_post_types( array( 'public' => true ), 'objects' ) as $type ) {
			if ( 'attachment' === $type->name ) {
				continue;
			}
			$taxonomies = array();
			foreach ( get_object_taxonomies( $type->name, 'objects' ) as $tax ) {
				if ( empty( $tax->show_ui ) || 'post_format' === $tax->name ) {
					continue;
				}
				$taxonomies[] = array(
					'name'         => $tax->name,
					'label'        => $tax->label,
					'hierarchical' => (bool) $tax->hierarchical,
				);
			}
			$out[] = array(
				'name'         => $type->name,
				'label'        => $type->label,
				'hierarchical' => (bool) $type->hierarchical,
				'supports'     => array_keys( array_filter( get_all_post_type_supports( $type->name ) ) ),
				'taxonomies'   => $taxonomies,
			);
		}
		return $out;
	}

	/**
	 * Names of the post types Orchly can write.
	 *
	 * @return string[]
	 */
	private static function type_names(): array {
		$names = array();
		foreach ( get_post_types( array( 'public' => true ) ) as $name ) {
			if ( 'attachment' !== $name ) {
				$names[] = (string) $name;
			}
		}
		return $names;
	}

	/**
	 * Whether Orchly can write a post type.
	 *
	 * @param string $type Post type.
	 */
	public static function editable_type( string $type ): bool {
		return in_array( $type, self::type_names(), true );
	}

	/**
	 * The post a live URL shows, across every public post type.
	 *
	 * @param string $url Absolute URL on this site.
	 * @return int|\WP_Error
	 */
	public static function resolve_url( string $url ) {
		$url = trim( $url );
		if ( '' === $url || ! filter_var( $url, FILTER_VALIDATE_URL ) ) {
			return Util::error( 'orchly_invalid_url', 'A valid absolute URL is required.' );
		}
		$parts = wp_parse_url( $url );
		$home  = wp_parse_url( home_url( '/' ) );
		$parts = is_array( $parts ) ? $parts : array();
		$home  = is_array( $home ) ? $home : array();
		if ( empty( $parts['host'] ) || Util::bare_host( $parts['host'] ) !== Util::home_host() ) {
			return Util::error( 'orchly_wrong_site', sprintf( '%1$s is not on this WordPress site (%2$s).', $url, home_url( '/' ) ) );
		}

		$id = url_to_postid( $url );
		if ( $id && self::findable( $id ) ) {
			return $id;
		}

		$path      = isset( $parts['path'] ) ? trim( rawurldecode( $parts['path'] ), '/' ) : '';
		$home_path = isset( $home['path'] ) ? trim( $home['path'], '/' ) : '';
		if ( '' !== $home_path && 0 === strpos( $path, $home_path ) ) {
			$path = trim( substr( $path, strlen( $home_path ) ), '/' );
		}

		if ( '' === $path ) {
			$front = (int) get_option( 'page_on_front' );
			if ( 'page' === get_option( 'show_on_front' ) && $front ) {
				return $front;
			}
			return Util::error( 'orchly_not_content', "This site's home page is the latest-posts list, which is not a post Orchly can edit.", 404 );
		}

		$types = self::type_names();
		$page  = get_page_by_path( $path, OBJECT, $types );
		if ( $page instanceof \WP_Post && self::findable( $page->ID ) ) {
			return (int) $page->ID;
		}

		// Last resort for unusual permalink structures: a slug that matches exactly one post.
		$slug = sanitize_title( basename( $path ) );
		if ( '' !== $slug ) {
			$found = get_posts(
				array(
					'name'             => $slug,
					'post_type'        => $types,
					'post_status'      => self::STATUSES,
					'numberposts'      => 2,
					'fields'           => 'ids',
					'suppress_filters' => true,
				)
			);
			if ( 1 === count( $found ) ) {
				return (int) $found[0];
			}
		}

		return Util::error( 'orchly_not_found', sprintf( 'No post or page on this site matches %s.', $url ), 404 );
	}

	/**
	 * A post Orchly can find and edit.
	 *
	 * @param int $id Post ID.
	 */
	private static function findable( int $id ): bool {
		$post = get_post( $id );
		return $post instanceof \WP_Post && self::editable_type( $post->post_type ) && in_array( $post->post_status, self::STATUSES, true );
	}

	/**
	 * The post a change targets.
	 *
	 * @param mixed $target `{post_id}` or `{url}`.
	 * @return int|\WP_Error
	 */
	public static function resolve_target( $target ) {
		if ( is_array( $target ) && ! empty( $target['post_id'] ) ) {
			$id = (int) $target['post_id'];
			return self::findable( $id ) ? $id : Util::error( 'orchly_not_found', sprintf( 'No post with ID %d.', $id ), 404 );
		}
		if ( is_array( $target ) && ! empty( $target['url'] ) && is_string( $target['url'] ) ) {
			return self::resolve_url( $target['url'] );
		}
		return Util::error( 'orchly_invalid_target', 'A page change needs target.post_id or target.url.' );
	}

	/**
	 * Id, URL and title, for change results.
	 *
	 * @param int $id Post ID.
	 * @return array{post_id: int, url: string, title: string}
	 */
	public static function target_summary( int $id ): array {
		return array(
			'post_id' => $id,
			'url'     => (string) get_permalink( $id ),
			'title'   => get_the_title( $id ),
		);
	}

	/**
	 * A post's stored body.
	 *
	 * @param int $id Post ID.
	 */
	public static function body( int $id ): string {
		$post = get_post( $id );
		return $post instanceof \WP_Post ? (string) $post->post_content : '';
	}

	/**
	 * One post.
	 *
	 * @param int      $id       Post ID.
	 * @param string[] $includes Extra parts: `content`, `acf`.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function get( int $id, array $includes = array() ) {
		$post = get_post( $id );
		if ( ! $post instanceof \WP_Post || ! self::findable( $id ) ) {
			return Util::error( 'orchly_not_found', sprintf( 'No post with ID %d.', $id ), 404 );
		}
		return self::serialize( $post, $includes );
	}

	/**
	 * A post as the API returns it.
	 *
	 * @param \WP_Post $post     Post.
	 * @param string[] $includes Extra parts: `content`, `acf`.
	 * @return array<string, mixed>
	 */
	public static function serialize( \WP_Post $post, array $includes = array() ): array {
		$thumb  = (int) get_post_thumbnail_id( $post );
		$author = get_userdata( (int) $post->post_author );
		$source = (string) get_post_meta( $post->ID, self::SOURCE_META, true );

		$data = array(
			'id'             => (int) $post->ID,
			'type'           => $post->post_type,
			'status'         => $post->post_status,
			'title'          => $post->post_title,
			'slug'           => $post->post_name,
			'url'            => get_permalink( $post ),
			'edit_url'       => get_edit_post_link( $post->ID, 'raw' ),
			'date'           => self::iso( $post->post_date_gmt, $post->post_date ),
			'modified'       => self::iso( $post->post_modified_gmt, $post->post_modified ),
			'author'         => $author ? array(
				'id'   => (int) $author->ID,
				'name' => $author->display_name,
			) : null,
			'parent'         => (int) $post->post_parent,
			'excerpt'        => $post->post_excerpt,
			'featured_image' => $thumb ? array(
				'id'  => $thumb,
				'url' => wp_get_attachment_url( $thumb ),
			) : null,
			'terms'          => self::terms_of( $post ),
			'seo'            => array(
				'plugin'    => Detector::primary(),
				'overrides' => (object) Overrides::all( (int) $post->ID ),
			),
			'source_id'      => '' !== $source ? $source : null,
		);
		if ( in_array( 'content', $includes, true ) ) {
			$data['content'] = $post->post_content;
		}
		if ( in_array( 'acf', $includes, true ) && Acf::active() ) {
			$data['acf'] = (object) Acf::values( (int) $post->ID );
		}
		return $data;
	}

	/**
	 * A post's terms, by taxonomy.
	 *
	 * @param \WP_Post $post Post.
	 */
	private static function terms_of( \WP_Post $post ): object {
		$out = array();
		foreach ( get_object_taxonomies( $post->post_type, 'objects' ) as $tax ) {
			if ( empty( $tax->show_ui ) || 'post_format' === $tax->name ) {
				continue;
			}
			$terms = wp_get_object_terms( $post->ID, $tax->name );
			if ( is_wp_error( $terms ) ) {
				continue;
			}
			$out[ $tax->name ] = array_map(
				static function ( $t ) {
					return array(
						'id'   => (int) $t->term_id,
						'name' => $t->name,
						'slug' => $t->slug,
					);
				},
				$terms
			);
		}
		return (object) $out;
	}

	/**
	 * ISO 8601 UTC for a post date, falling back to the local date when the GMT one is unset.
	 *
	 * @param string $gmt   GMT datetime.
	 * @param string $local Local datetime.
	 */
	private static function iso( string $gmt, string $local ): ?string {
		if ( '' === $gmt || '0000-00-00 00:00:00' === $gmt ) {
			if ( '' === $local || '0000-00-00 00:00:00' === $local ) {
				return null;
			}
			$gmt = get_gmt_from_date( $local );
		}
		return Util::iso( $gmt );
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Writing
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Create a post.
	 *
	 * @param array<string, mixed>|null $input Content fields. See readme for the full list.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function create( ?array $input ) {
		if ( null === $input ) {
			return Util::error( 'orchly_invalid_body', 'Send the content as a JSON object.' );
		}
		$type = isset( $input['type'] ) && is_string( $input['type'] ) ? sanitize_key( $input['type'] ) : 'post';
		if ( ! self::editable_type( $type ) ) {
			return Util::error( 'orchly_invalid_type', sprintf( '"%s" is not a public post type on this site.', $type ) );
		}
		$type_object = get_post_type_object( $type );
		if ( ! $type_object || ! current_user_can( $type_object->cap->create_posts ) ) {
			return Util::error( 'orchly_forbidden', sprintf( 'The connected WordPress user cannot create %s.', $type_object ? $type_object->label : $type ), 403 );
		}

		$source = isset( $input['source_id'] ) && is_scalar( $input['source_id'] ) ? substr( sanitize_text_field( (string) $input['source_id'] ), 0, 191 ) : '';
		if ( '' !== $source ) {
			$existing = self::find_by_source( $source );
			$post     = $existing ? get_post( $existing ) : null;
			if ( $post instanceof \WP_Post ) {
				$out             = self::serialize( $post );
				$out['existing'] = true;
				return $out;
			}
		}

		if ( ! isset( $input['title'] ) || ! is_string( $input['title'] ) || '' === trim( $input['title'] ) ) {
			return Util::error( 'orchly_missing_title', 'A title is required to create a post.' );
		}

		$core = self::prepare_core( $input, $type );
		if ( is_wp_error( $core ) ) {
			return $core;
		}
		$extras = self::prepare_extras( $input, $type );
		if ( is_wp_error( $extras ) ) {
			return $extras;
		}

		$id = wp_insert_post(
			wp_slash(
				array_merge(
					array(
						'post_type'   => $type,
						'post_status' => 'draft',
						'post_author' => get_current_user_id(),
					),
					$core
				)
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return Util::error( 'orchly_create_failed', $id->get_error_message() );
		}

		// Recorded before anything else can fail, so a retry finds this post instead of making another.
		if ( '' !== $source ) {
			update_post_meta( $id, self::SOURCE_META, wp_slash( $source ) );
		}

		$warnings = array();
		self::apply_extras( $id, $extras, $warnings );
		if ( $extras['sideload'] && isset( $core['post_content'] ) ) {
			Media::sideload_into_post( $id, $warnings );
		}

		$post = get_post( $id );
		if ( ! $post instanceof \WP_Post ) {
			return Util::error( 'orchly_create_failed', 'WordPress did not keep the new post.' );
		}
		ChangeLog::log(
			array(
				'kind'        => 'publish',
				'target_type' => 'post',
				'target_id'   => $id,
				'field'       => 'create',
				'before'      => null,
				'after'       => array(
					'type'   => $type,
					'status' => $post->post_status,
					'title'  => $post->post_title,
				),
				'via'         => 'orchly',
				'source'      => $source,
			)
		);
		do_action( 'orchly_content_saved', $id, $input, true );

		$out             = self::serialize( $post );
		$out['warnings'] = $warnings;
		return $out;
	}

	/**
	 * Change only the fields that were sent.
	 *
	 * @param int                       $id    Post ID.
	 * @param array<string, mixed>|null $input Content fields.
	 * @return array<string, mixed>|\WP_Error
	 */
	public static function update( int $id, ?array $input ) {
		if ( null === $input ) {
			return Util::error( 'orchly_invalid_body', 'Send the content as a JSON object.' );
		}
		$post = get_post( $id );
		if ( ! $post instanceof \WP_Post || ! self::findable( $id ) ) {
			return Util::error( 'orchly_not_found', sprintf( 'No post with ID %d.', $id ), 404 );
		}
		if ( ! current_user_can( 'edit_post', $id ) ) {
			return Util::error( 'orchly_forbidden', 'The connected WordPress user cannot edit this post.', 403 );
		}

		$core = self::prepare_core( $input, $post->post_type );
		if ( is_wp_error( $core ) ) {
			return $core;
		}
		$extras = self::prepare_extras( $input, $post->post_type );
		if ( is_wp_error( $extras ) ) {
			return $extras;
		}

		$keys   = self::snapshot_keys( $core, $extras );
		$before = self::snapshot( $id, $keys );

		if ( $core ) {
			$core['ID'] = $id;
			$result     = wp_update_post( wp_slash( $core ), true );
			if ( is_wp_error( $result ) ) {
				return Util::error( 'orchly_update_failed', $result->get_error_message() );
			}
		}

		$warnings = array();
		self::apply_extras( $id, $extras, $warnings );
		if ( $extras['sideload'] && isset( $core['post_content'] ) ) {
			Media::sideload_into_post( $id, $warnings );
		}

		if ( $keys ) {
			ChangeLog::log(
				array(
					'kind'        => 'publish',
					'target_type' => 'post',
					'target_id'   => $id,
					'field'       => 'update',
					'before'      => $before,
					'after'       => self::snapshot( $id, $keys ),
					'via'         => 'orchly',
				)
			);
		}
		do_action( 'orchly_content_saved', $id, $input, false );

		$updated         = get_post( $id );
		$out             = $updated instanceof \WP_Post ? self::serialize( $updated ) : array( 'id' => $id );
		$out['warnings'] = $warnings;
		return $out;
	}

	/**
	 * The post created from an Orchly document.
	 *
	 * @param string $source Orchly document id.
	 * @return int 0 when none.
	 */
	private static function find_by_source( string $source ): int {
		$found = get_posts(
			array(
				'post_type'        => self::type_names(),
				'post_status'      => self::STATUSES,
				'meta_key'         => self::SOURCE_META, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'       => $source, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'fields'           => 'ids',
				'numberposts'      => 1,
				'suppress_filters' => true,
			)
		);
		return $found ? (int) $found[0] : 0;
	}

	/**
	 * Core post fields present in the input, as wp_insert_post arguments.
	 *
	 * @param array<string, mixed> $input Input.
	 * @param string               $type  Post type.
	 * @return array<string, mixed>|\WP_Error
	 */
	private static function prepare_core( array $input, string $type ) {
		$type_object = get_post_type_object( $type );
		$out         = array();

		foreach ( array(
			'title'   => 'post_title',
			'content' => 'post_content',
			'excerpt' => 'post_excerpt',
			'slug'    => 'post_name',
		) as $key => $column ) {
			if ( ! array_key_exists( $key, $input ) ) {
				continue;
			}
			if ( ! is_string( $input[ $key ] ) ) {
				return Util::error( 'orchly_invalid_value', sprintf( '%s must be text.', $key ) );
			}
			$value = $input[ $key ];
			if ( 'title' === $key ) {
				$value = trim( wp_strip_all_tags( $value ) );
			} elseif ( 'slug' === $key ) {
				$value = sanitize_title( $value );
			}
			$out[ $column ] = $value;
		}

		if ( array_key_exists( 'status', $input ) ) {
			if ( ! in_array( $input['status'], self::STATUSES, true ) ) {
				return Util::error( 'orchly_invalid_status', 'status must be draft, publish, pending, private or future.' );
			}
			if ( in_array( $input['status'], self::PUBLISHING_STATUSES, true ) ) {
				if ( ! Settings::allows( 'publish_content' ) ) {
					return Settings::not_allowed( 'publish_content' );
				}
				if ( ! $type_object || ! current_user_can( $type_object->cap->publish_posts ) ) {
					return Util::error( 'orchly_forbidden', 'The connected WordPress user cannot publish this content.', 403 );
				}
			}
			$out['post_status'] = $input['status'];
		}

		if ( array_key_exists( 'date', $input ) && null !== $input['date'] ) {
			$timestamp = is_string( $input['date'] ) ? strtotime( $input['date'] ) : false;
			if ( false === $timestamp ) {
				return Util::error( 'orchly_invalid_date', 'date must be an ISO 8601 date and time.' );
			}
			$gmt                  = gmdate( 'Y-m-d H:i:s', $timestamp );
			$out['post_date_gmt'] = $gmt;
			$out['post_date']     = get_date_from_gmt( $gmt );
			$out['edit_date']     = true;
		}

		if ( array_key_exists( 'author', $input ) ) {
			$user = is_numeric( $input['author'] ) ? get_userdata( (int) $input['author'] ) : false;
			if ( ! $user || ! user_can( $user, 'edit_posts' ) ) {
				return Util::error( 'orchly_invalid_author', 'author must be the ID of a user who can write posts.' );
			}
			$out['post_author'] = (int) $user->ID;
		}

		if ( array_key_exists( 'parent', $input ) ) {
			$parent = is_numeric( $input['parent'] ) ? (int) $input['parent'] : 0;
			if ( $parent && ( ! is_post_type_hierarchical( $type ) || ! get_post( $parent ) ) ) {
				return Util::error( 'orchly_invalid_parent', 'parent must be an existing page of a hierarchical post type.' );
			}
			$out['post_parent'] = $parent;
		}

		return $out;
	}

	/**
	 * Taxonomy, featured image, SEO, custom fields and ACF, validated before anything is written.
	 *
	 * @param array<string, mixed> $input Input.
	 * @param string               $type  Post type.
	 * @return array{terms: array<string, array<int, int|string>>, featured: mixed, has_featured: bool, seo: array<string, mixed>, meta: array<string, mixed>, acf: array<string, mixed>, sideload: bool}|\WP_Error
	 */
	private static function prepare_extras( array $input, string $type ) {
		$out = array(
			'terms'        => array(),
			'featured'     => null,
			'has_featured' => false,
			'seo'          => array(),
			'meta'         => array(),
			'acf'          => array(),
			'sideload'     => ! isset( $input['sideload_images'] ) || (bool) $input['sideload_images'],
		);

		$terms = array();
		if ( array_key_exists( 'categories', $input ) ) {
			$terms['category'] = $input['categories'];
		}
		if ( array_key_exists( 'tags', $input ) ) {
			$terms['post_tag'] = $input['tags'];
		}
		if ( isset( $input['terms'] ) ) {
			if ( ! is_array( $input['terms'] ) ) {
				return Util::error( 'orchly_invalid_value', 'terms must map a taxonomy name to a list of terms.' );
			}
			$terms = array_merge( $terms, $input['terms'] );
		}
		foreach ( $terms as $taxonomy => $values ) {
			$taxonomy = (string) $taxonomy;
			if ( ! is_object_in_taxonomy( $type, $taxonomy ) ) {
				return Util::error( 'orchly_invalid_taxonomy', sprintf( '%1$s does not use the "%2$s" taxonomy.', $type, $taxonomy ) );
			}
			if ( ! is_array( $values ) ) {
				return Util::error( 'orchly_invalid_value', sprintf( '%s must be a list of term IDs or names.', $taxonomy ) );
			}
			foreach ( $values as $value ) {
				if ( ! is_int( $value ) && ! is_string( $value ) ) {
					return Util::error( 'orchly_invalid_value', sprintf( '%s must be a list of term IDs or names.', $taxonomy ) );
				}
			}
			$out['terms'][ $taxonomy ] = array_values( $values );
		}

		if ( array_key_exists( 'featured_image', $input ) ) {
			$image = $input['featured_image'];
			if ( null !== $image && ! ( is_array( $image ) && ( isset( $image['id'] ) || ( isset( $image['url'] ) && is_string( $image['url'] ) ) ) ) ) {
				return Util::error( 'orchly_invalid_value', 'featured_image must be {"url": "..."} or {"id": 123}, or null to remove it.' );
			}
			$out['featured']     = $image;
			$out['has_featured'] = true;
		}

		if ( isset( $input['seo'] ) ) {
			if ( ! is_array( $input['seo'] ) ) {
				return Util::error( 'orchly_invalid_value', 'seo must be an object of SEO fields.' );
			}
			if ( $input['seo'] && ! Settings::allows( 'seo' ) ) {
				return Settings::not_allowed( 'seo' );
			}
			foreach ( $input['seo'] as $field => $value ) {
				$field = (string) $field;
				if ( ! in_array( $field, Overrides::FIELDS, true ) ) {
					return Util::error( 'orchly_unknown_field', sprintf( 'Unknown SEO field "%s".', $field ) );
				}
				$clean = Overrides::sanitize( $field, $value );
				if ( is_wp_error( $clean ) ) {
					return $clean;
				}
				$out['seo'][ $field ] = $clean;
			}
		}

		if ( isset( $input['meta'] ) ) {
			if ( ! is_array( $input['meta'] ) ) {
				return Util::error( 'orchly_invalid_value', 'meta must be an object of custom fields.' );
			}
			foreach ( $input['meta'] as $key => $value ) {
				if ( ! is_string( $key ) || ! preg_match( '/^[A-Za-z0-9_\-:.]{1,191}$/', $key ) || is_protected_meta( $key, 'post' ) ) {
					return Util::error( 'orchly_protected_meta', sprintf( 'The custom field "%s" cannot be written.', is_string( $key ) ? $key : '' ) );
				}
				if ( is_object( $value ) ) {
					return Util::error( 'orchly_invalid_value', sprintf( 'The custom field "%s" has an unsupported value.', $key ) );
				}
				$out['meta'][ $key ] = $value;
			}
		}

		if ( isset( $input['acf'] ) ) {
			$acf = Acf::prepare( $input['acf'] );
			if ( is_wp_error( $acf ) ) {
				return $acf;
			}
			$out['acf'] = $acf;
		}

		return $out;
	}

	/**
	 * Write the validated extras.
	 *
	 * @param int                  $id       Post ID.
	 * @param array<string, mixed> $extras   From prepare_extras.
	 * @param string[]             $warnings Collected non-fatal problems.
	 */
	private static function apply_extras( int $id, array $extras, array &$warnings ): void {
		foreach ( $extras['terms'] as $taxonomy => $values ) {
			$ids = self::resolve_terms( $taxonomy, $values, $warnings );
			$set = wp_set_object_terms( $id, $ids, $taxonomy, false );
			if ( is_wp_error( $set ) ) {
				$warnings[] = sprintf( 'Could not set %1$s: %2$s', $taxonomy, $set->get_error_message() );
			}
		}

		if ( $extras['has_featured'] ) {
			$image = $extras['featured'];
			if ( null === $image ) {
				delete_post_thumbnail( $id );
			} elseif ( isset( $image['id'] ) ) {
				if ( wp_attachment_is_image( (int) $image['id'] ) ) {
					set_post_thumbnail( $id, (int) $image['id'] );
				} else {
					$warnings[] = sprintf( 'Featured image %d is not an image in the media library.', (int) $image['id'] );
				}
			} else {
				$attachment = Media::from_url( (string) $image['url'], $id, isset( $image['alt'] ) && is_string( $image['alt'] ) ? $image['alt'] : '' );
				if ( is_wp_error( $attachment ) ) {
					$warnings[] = 'Featured image not set: ' . $attachment->get_error_message();
				} else {
					set_post_thumbnail( $id, $attachment );
				}
			}
		}

		foreach ( $extras['seo'] as $field => $value ) {
			Overrides::set( $id, $field, $value );
		}

		foreach ( $extras['meta'] as $key => $value ) {
			if ( null === $value ) {
				delete_post_meta( $id, $key );
			} else {
				update_post_meta( $id, $key, wp_slash( $value ) );
			}
		}

		if ( $extras['acf'] ) {
			Acf::apply( $id, $extras['acf'] );
		}
	}

	/**
	 * Term IDs for a list of IDs or names. Names that do not exist yet are created.
	 *
	 * @param string               $taxonomy Taxonomy.
	 * @param array<int, int|string> $values IDs or names.
	 * @param string[]             $warnings Collected problems.
	 * @return int[]
	 */
	private static function resolve_terms( string $taxonomy, array $values, array &$warnings ): array {
		$ids = array();
		foreach ( $values as $value ) {
			if ( is_int( $value ) || ctype_digit( (string) $value ) ) {
				$term = get_term( (int) $value, $taxonomy );
				if ( $term instanceof \WP_Term ) {
					$ids[] = (int) $term->term_id;
				} else {
					$warnings[] = sprintf( 'No %1$s with ID %2$d.', $taxonomy, (int) $value );
				}
				continue;
			}
			$name = trim( (string) $value );
			if ( '' === $name ) {
				continue;
			}
			$term = get_term_by( 'name', $name, $taxonomy );
			if ( ! $term ) {
				$term = get_term_by( 'slug', sanitize_title( $name ), $taxonomy );
			}
			if ( $term instanceof \WP_Term ) {
				$ids[] = (int) $term->term_id;
				continue;
			}
			$created = wp_insert_term( $name, $taxonomy );
			if ( is_wp_error( $created ) ) {
				$warnings[] = sprintf( 'Could not create %1$s "%2$s": %3$s', $taxonomy, $name, $created->get_error_message() );
			} else {
				$ids[] = (int) $created['term_id'];
			}
		}
		return array_values( array_unique( $ids ) );
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Snapshots, for the change log and for undo
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Snapshot keys an update touches: `title`, `terms:category`, `seo:title`, `meta:foo`, `acf:field_x`.
	 *
	 * @param array<string, mixed> $core   From prepare_core.
	 * @param array<string, mixed> $extras From prepare_extras.
	 * @return string[]
	 */
	private static function snapshot_keys( array $core, array $extras ): array {
		$keys = array();
		foreach ( self::CORE_KEYS as $column => $key ) {
			if ( array_key_exists( $column, $core ) ) {
				$keys[] = $key;
			}
		}
		foreach ( array_keys( $extras['terms'] ) as $taxonomy ) {
			$keys[] = 'terms:' . $taxonomy;
		}
		if ( $extras['has_featured'] ) {
			$keys[] = 'featured_image';
		}
		foreach ( array_keys( $extras['seo'] ) as $field ) {
			$keys[] = 'seo:' . $field;
		}
		foreach ( array_keys( $extras['meta'] ) as $meta_key ) {
			$keys[] = 'meta:' . $meta_key;
		}
		foreach ( array_keys( $extras['acf'] ) as $field_key ) {
			$keys[] = 'acf:' . $field_key;
		}
		return $keys;
	}

	/**
	 * Current values for snapshot keys.
	 *
	 * @param int      $id   Post ID.
	 * @param string[] $keys Snapshot keys.
	 * @return array<string, mixed>
	 */
	public static function snapshot( int $id, array $keys ): array {
		clean_post_cache( $id );
		$post    = get_post( $id );
		$columns = array_flip( self::CORE_KEYS );
		$out     = array();

		foreach ( $keys as $key ) {
			if ( isset( $columns[ $key ] ) ) {
				$value       = $post instanceof \WP_Post ? $post->{$columns[ $key ]} : null;
				$out[ $key ] = in_array( $key, array( 'author', 'parent' ), true ) ? (int) $value : $value;
			} elseif ( 'featured_image' === $key ) {
				$out[ $key ] = (int) get_post_thumbnail_id( $id );
			} elseif ( 0 === strpos( $key, 'terms:' ) ) {
				$ids = wp_get_object_terms( $id, substr( $key, 6 ), array( 'fields' => 'ids' ) );
				$ids = is_wp_error( $ids ) ? array() : array_map( 'intval', $ids );
				sort( $ids );
				$out[ $key ] = $ids;
			} elseif ( 0 === strpos( $key, 'seo:' ) ) {
				$out[ $key ] = Overrides::get( $id, substr( $key, 4 ) );
			} elseif ( 0 === strpos( $key, 'meta:' ) ) {
				$meta_key    = substr( $key, 5 );
				$out[ $key ] = metadata_exists( 'post', $id, $meta_key ) ? get_post_meta( $id, $meta_key, true ) : null;
			} elseif ( 0 === strpos( $key, 'acf:' ) ) {
				$out[ $key ] = Acf::value( $id, substr( $key, 4 ) );
			}
		}
		return $out;
	}

	/**
	 * Put a post back to a snapshot.
	 *
	 * @param int                  $id     Post ID.
	 * @param array<string, mixed> $values Snapshot from snapshot().
	 * @return true|\WP_Error
	 */
	public static function restore( int $id, array $values ) {
		$columns = array_flip( self::CORE_KEYS );
		$postarr = array();
		foreach ( $values as $key => $value ) {
			if ( isset( $columns[ $key ] ) ) {
				$postarr[ $columns[ $key ] ] = $value;
			}
		}
		if ( isset( $postarr['post_date_gmt'] ) ) {
			if ( ! $postarr['post_date_gmt'] || '0000-00-00 00:00:00' === $postarr['post_date_gmt'] ) {
				// A draft with no fixed date. Restore the floating date rather than inventing one.
				$postarr['post_date_gmt'] = '0000-00-00 00:00:00';
			} else {
				$postarr['post_date'] = get_date_from_gmt( (string) $postarr['post_date_gmt'] );
				$postarr['edit_date'] = true;
			}
		}
		if ( $postarr ) {
			$postarr['ID'] = $id;
			$result        = wp_update_post( wp_slash( $postarr ), true );
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}

		$acf = array();
		foreach ( $values as $key => $value ) {
			$key = (string) $key;
			if ( 'featured_image' === $key ) {
				if ( $value ) {
					set_post_thumbnail( $id, (int) $value );
				} else {
					delete_post_thumbnail( $id );
				}
			} elseif ( 0 === strpos( $key, 'terms:' ) ) {
				wp_set_object_terms( $id, array_map( 'intval', (array) $value ), substr( $key, 6 ), false );
			} elseif ( 0 === strpos( $key, 'seo:' ) ) {
				Overrides::set( $id, substr( $key, 4 ), $value );
			} elseif ( 0 === strpos( $key, 'meta:' ) ) {
				if ( null === $value ) {
					delete_post_meta( $id, substr( $key, 5 ) );
				} else {
					update_post_meta( $id, substr( $key, 5 ), wp_slash( $value ) );
				}
			} elseif ( 0 === strpos( $key, 'acf:' ) ) {
				$acf[ substr( $key, 4 ) ] = $value;
			}
		}
		if ( $acf && Acf::active() ) {
			Acf::apply( $id, $acf );
		}
		return true;
	}

	// ─────────────────────────────────────────────────────────────────────────────────────────
	// Lookups for the publish form
	// ─────────────────────────────────────────────────────────────────────────────────────────

	/**
	 * Terms in a taxonomy.
	 *
	 * @param string $taxonomy Taxonomy.
	 * @param string $search   Search text.
	 * @param int    $per_page Maximum results.
	 * @return array<int, array<string, mixed>>|\WP_Error
	 */
	public static function terms( string $taxonomy, string $search = '', int $per_page = 100 ) {
		if ( ! taxonomy_exists( $taxonomy ) ) {
			return Util::error( 'orchly_invalid_taxonomy', sprintf( 'There is no "%s" taxonomy on this site.', $taxonomy ), 404 );
		}
		$terms = get_terms(
			array(
				'taxonomy'   => $taxonomy,
				'hide_empty' => false,
				'search'     => $search,
				'number'     => max( 1, min( 100, $per_page ) ),
				'orderby'    => 'name',
			)
		);
		if ( is_wp_error( $terms ) ) {
			return $terms;
		}
		$out = array();
		foreach ( (array) $terms as $t ) {
			if ( $t instanceof \WP_Term ) {
				$out[] = array(
					'id'     => (int) $t->term_id,
					'name'   => $t->name,
					'slug'   => $t->slug,
					'parent' => (int) $t->parent,
					'count'  => (int) $t->count,
				);
			}
		}
		return $out;
	}

	/**
	 * People who can write posts. No email addresses leave the site.
	 *
	 * @param string $search Search text.
	 * @return array<int, array<string, mixed>>
	 */
	public static function authors( string $search = '' ): array {
		$args = array(
			'capability' => array( 'edit_posts' ),
			'number'     => 100,
			'orderby'    => 'display_name',
		);
		if ( '' !== $search ) {
			$args['search']         = '*' . $search . '*';
			$args['search_columns'] = array( 'user_login', 'user_nicename', 'display_name' );
		}
		return array_map(
			static function ( $u ) {
				return array(
					'id'   => (int) $u->ID,
					'name' => $u->display_name,
					'slug' => $u->user_nicename,
				);
			},
			get_users( $args )
		);
	}
}
