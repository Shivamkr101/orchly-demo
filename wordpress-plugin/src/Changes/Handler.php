<?php
/**
 * One kind of change Orchly can make and undo.
 *
 * A handler owns the part only it knows: how to validate a value, read the current one, write the new
 * one, and put the old one back. The Changes service owns everything shared: permissions, dry runs,
 * request ids, the change log, conflict-safe undo, and the extension actions.
 *
 * To add a kind of change, implement this and add an instance through the `orchly_change_handlers`
 * filter.
 *
 * @package Orchly
 */

namespace Orchly\Changes;

defined( 'ABSPATH' ) || exit;

/**
 * Change handler contract.
 */
interface Handler {

	/**
	 * The `field` values in a change request this handler applies. Empty for undo-only handlers.
	 *
	 * @return string[]
	 */
	public function fields(): array;

	/**
	 * The change log `kind` values this handler undoes.
	 *
	 * @return string[]
	 */
	public function kinds(): array;

	/**
	 * The permission a site owner can switch off to refuse these changes. One of Settings::PERMISSIONS.
	 */
	public function scope(): string;

	/**
	 * Validate a change and, unless it is a dry run, make it.
	 *
	 * @param array<string, mixed> $change  The change as sent.
	 * @param bool                 $dry_run Report what would change without writing.
	 * @return array<string, mixed>|\WP_Error `{kind, target_type, target_id?, target_key?, field, before, after, via, target}`.
	 */
	public function apply( array $change, bool $dry_run );

	/**
	 * Put back the value a change replaced.
	 *
	 * Must return an `orchly_conflict` error, unless forced, when the current value is no longer the value
	 * the change wrote: undo must never silently throw away a later edit.
	 *
	 * @param array<string, mixed> $row   Change log row, with `before` and `after` decoded.
	 * @param bool                 $force Undo even if the value changed since.
	 * @return true|\WP_Error
	 */
	public function revert( array $row, bool $force );
}
