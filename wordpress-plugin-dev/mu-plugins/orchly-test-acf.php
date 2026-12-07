<?php
/**
 * Test stack only: one Advanced Custom Fields field on posts, for the ACF tests.
 *
 * @package Orchly
 */

defined( 'ABSPATH' ) || exit;

add_action(
	'acf/init',
	static function () {
		if ( ! function_exists( 'acf_add_local_field_group' ) ) {
			return;
		}
		acf_add_local_field_group(
			array(
				'key'      => 'group_e2e',
				'title'    => 'E2E',
				'fields'   => array(
					array(
						'key'   => 'field_e2e_subtitle',
						'label' => 'Subtitle',
						'name'  => 'e2e_subtitle',
						'type'  => 'text',
					),
				),
				'location' => array(
					array(
						array(
							'param'    => 'post_type',
							'operator' => '==',
							'value'    => 'post',
						),
					),
				),
			)
		);
	}
);
