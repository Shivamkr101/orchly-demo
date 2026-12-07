<?php
/**
 * Which handler owns which field and which change kind.
 *
 * @package Orchly
 */

namespace Orchly\Changes;

defined( 'ABSPATH' ) || exit;

/**
 * Handler lookup.
 */
final class Registry {

	/**
	 * Field => handler.
	 *
	 * @var array<string, Handler>
	 */
	private $by_field = array();

	/**
	 * Kind => handler.
	 *
	 * @var array<string, Handler>
	 */
	private $by_kind = array();

	/**
	 * Every handler, in the order added.
	 *
	 * @var Handler[]
	 */
	private $handlers = array();

	/**
	 * Add a handler. A later handler for the same field or kind replaces an earlier one.
	 *
	 * @param Handler $handler Handler.
	 */
	public function add( Handler $handler ): void {
		$this->handlers[] = $handler;
		foreach ( $handler->fields() as $field ) {
			$this->by_field[ $field ] = $handler;
		}
		foreach ( $handler->kinds() as $kind ) {
			$this->by_kind[ $kind ] = $handler;
		}
	}

	/**
	 * Handler for a change request field.
	 *
	 * @param string $field Field.
	 */
	public function for_field( string $field ): ?Handler {
		return isset( $this->by_field[ $field ] ) ? $this->by_field[ $field ] : null;
	}

	/**
	 * Handler for a change log kind.
	 *
	 * @param string $kind Kind.
	 */
	public function for_kind( string $kind ): ?Handler {
		return isset( $this->by_kind[ $kind ] ) ? $this->by_kind[ $kind ] : null;
	}

	/**
	 * Every handler.
	 *
	 * @return Handler[]
	 */
	public function all(): array {
		return $this->handlers;
	}
}
