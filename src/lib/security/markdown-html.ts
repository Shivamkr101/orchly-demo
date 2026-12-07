/**
 * Raw HTML in markdown we did not write (AI answers, scraped pages), made safe to render.
 * rehype-raw turns HTML inside the markdown into real elements, which is what lets a `<mark>` the
 * drawer adds (or a table an answer contains) render. Without a sanitizer after it, a response or a
 * scraped page carrying `<img onerror>` or `<iframe>` would run in the app's origin. The schema is GitHub's
 * (no script, style, iframe, event handlers or javascript: URLs) plus `mark`, the one tag we inject.
 */
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import type { Options } from 'react-markdown';

const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark'],
};

/** rehypePlugins for a ReactMarkdown that renders untrusted markdown with inline HTML. */
export const safeRawHtmlPlugins: NonNullable<Options['rehypePlugins']> = [rehypeRaw, [rehypeSanitize, schema]];
