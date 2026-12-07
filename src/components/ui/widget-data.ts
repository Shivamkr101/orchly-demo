'use client';

/**
 * Rows a widget hands over when something reads it off the screen (the assistant's "select from
 * screen" picker), so a chart gives its series rather than the text it happens to render.
 */
const widgetData = new WeakMap<Element, () => unknown>();

/** Registers the rows behind a widget element. Returns an unregister. */
export function registerWidgetData(el: Element | null, get: () => unknown): () => void {
  if (!el) return () => {};
  widgetData.set(el, get);
  return () => widgetData.delete(el);
}

/** Rows registered by the element itself or by a marked widget inside it. */
export function widgetRows(el: Element): unknown {
  const own = widgetData.get(el)?.();
  if (own !== undefined) return own;
  for (const inner of el.querySelectorAll('[data-agent-widget]')) {
    const rows = widgetData.get(inner)?.();
    if (rows !== undefined) return rows;
  }
  return undefined;
}
