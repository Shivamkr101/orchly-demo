<?php
/**
 * Change rows with undo. Used by Overview and Changes.
 *
 * @package Orchly
 * @var array<int, array<string, mixed>> $orchly_items   Rows from ChangeLog::query().
 * @var bool                             $orchly_compact Hide the "in WordPress" note.
 */

use Orchly\Admin\Admin;

defined( 'ABSPATH' ) || exit;

if ( empty( $orchly_items ) ) : ?>
	<div class="o-empty o-empty--compact">
		<div class="o-empty__art">
			<div class="o-empty__grid"></div>
			<div class="o-empty__tile">
				<svg class="o-icon o-icon--lg" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 3"/></svg>
			</div>
		</div>
		<p class="o-empty__title"><?php esc_html_e( 'No changes yet', 'orchly' ); ?></p>
		<p class="o-empty__text"><?php esc_html_e( 'Anything Orchly publishes or fixes shows up here.', 'orchly' ); ?></p>
	</div>
	<?php
	return;
endif;
?>
<div class="o-table-wrap">
	<table class="o-table">
		<thead>
			<tr>
				<th><?php esc_html_e( 'Change', 'orchly' ); ?></th>
				<th><?php esc_html_e( 'Where', 'orchly' ); ?></th>
				<th><?php esc_html_e( 'Before and after', 'orchly' ); ?></th>
				<th><?php esc_html_e( 'When', 'orchly' ); ?></th>
				<th class="o-table__actions"><span class="screen-reader-text"><?php esc_html_e( 'Undo', 'orchly' ); ?></span></th>
			</tr>
		</thead>
		<tbody>
			<?php foreach ( $orchly_items as $orchly_item ) : ?>
				<?php
				$orchly_field     = (string) $orchly_item['field'];
				$orchly_is_create = 'publish' === $orchly_item['kind'] && 'create' === $orchly_field;
				?>
				<tr data-change="<?php echo esc_attr( (string) $orchly_item['id'] ); ?>"<?php echo 'applied' === $orchly_item['status'] ? '' : ' class="is-undone"'; ?>>
					<td>
						<span class="o-chip o-chip--<?php echo esc_attr( Admin::kind_tone( (string) $orchly_item['kind'] ) ); ?>">
							<?php echo esc_html( Admin::change_label( (string) $orchly_item['kind'], $orchly_field ) ); ?>
						</span>
					</td>
					<td class="o-table__where">
						<?php if ( 'post' === $orchly_item['target_type'] ) : ?>
							<?php if ( ! empty( $orchly_item['target_url'] ) ) : ?>
								<a href="<?php echo esc_url( (string) $orchly_item['target_url'] ); ?>" target="_blank" rel="noopener"><?php echo esc_html( '' !== (string) $orchly_item['target_title'] ? (string) $orchly_item['target_title'] : __( '(no title)', 'orchly' ) ); ?></a>
							<?php else : ?>
								<span class="o-muted"><?php esc_html_e( 'Deleted post', 'orchly' ); ?></span>
							<?php endif; ?>
						<?php elseif ( 'redirect' === $orchly_item['kind'] ) : ?>
							<code><?php echo esc_html( (string) $orchly_item['target_key'] ); ?></code>
						<?php else : ?>
							<?php esc_html_e( 'Whole site', 'orchly' ); ?>
						<?php endif; ?>
					</td>
					<td class="o-table__diff">
						<?php if ( $orchly_is_create ) : ?>
							<span class="o-muted"><?php echo esc_html( Admin::preview( $orchly_item['after'], $orchly_field, (bool) $orchly_item['after_truncated'] ) ); ?></span>
						<?php else : ?>
							<span class="o-diff__before"><?php echo esc_html( Admin::preview( $orchly_item['before'], $orchly_field, (bool) $orchly_item['before_truncated'], 'before' ) ); ?></span>
							<svg class="o-icon o-diff__arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
							<span class="o-diff__after"><?php echo esc_html( Admin::preview( $orchly_item['after'], $orchly_field, (bool) $orchly_item['after_truncated'], 'after' ) ); ?></span>
						<?php endif; ?>
					</td>
					<td class="o-table__when">
						<span title="<?php echo esc_attr( (string) $orchly_item['created_at'] ); ?>"><?php echo esc_html( Admin::ago( $orchly_item['created_at'] ) ); ?></span>
						<?php if ( empty( $orchly_compact ) && 'admin' === $orchly_item['actor'] ) : ?>
							<span class="o-muted"><?php esc_html_e( 'in WordPress', 'orchly' ); ?></span>
						<?php endif; ?>
					</td>
					<td class="o-table__actions">
						<?php if ( 'applied' === $orchly_item['status'] ) : ?>
							<button type="button" class="o-btn o-btn--ghost o-btn--sm" data-orchly-undo="<?php echo esc_attr( (string) $orchly_item['id'] ); ?>">
								<?php echo $orchly_is_create ? esc_html__( 'Move to trash', 'orchly' ) : esc_html__( 'Undo', 'orchly' ); ?>
							</button>
						<?php else : ?>
							<span class="o-chip o-chip--slate"><?php esc_html_e( 'Undone', 'orchly' ); ?></span>
						<?php endif; ?>
					</td>
				</tr>
			<?php endforeach; ?>
		</tbody>
	</table>
</div>
