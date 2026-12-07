/**
 * Every filter in the app, in one place. A page never styles its own filter button, popover or
 * applied-filter tag: it picks one of these and passes its own state through.
 *
 *   FilterButton    the one trigger: ghost when nothing is applied, secondary with a count when it is
 *   FilterPopover   FilterButton plus the popover it opens
 *   FilterPanel     the popover body for condition builders: rows, then a footer (Add filter, Clear all)
 *   FilterChip(s)   applied filters as grey removable tags under the toolbar, with Clear all
 *
 * Three ready-made filters sit on top:
 *
 *   FacetFilter / FacetChips          pick values from lists (status, type, folder), each counted
 *   ConditionFilter / ConditionChips  field, operator and typed value (domain contains x, frequency at least 5)
 *   SectionFilter                     many kinds of filter in folding sections, drafted and applied
 *                                     together (Organic: keywords, pages, presets, segments); bodies
 *                                     from FilterRules and FilterOptions (list or pills)
 *
 * Builders with their own state shape (the table views, Organic) compose the primitives directly.
 */
export * from './primitives'
export * from './facets'
export * from './conditions'
export * from './sections'
