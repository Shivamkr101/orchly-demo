'use client';

/**
 * Read-only markdown, rendered one way everywhere. `plain` leaves typography to the caller's
 * container; `compact` sizes a few lines for a panel. `rawHtml` is for markdown we did not write (AI
 * answers, scraped pages): its inline HTML goes through safeRawHtmlPlugins, which sanitizes it.
 * Editors, streamed chat (streamdown) and server-side turndown are separate on purpose.
 */
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { safeRawHtmlPlugins } from '@/lib/security/markdown-html';
import { cn } from '@/lib/utils';

const REMARK_PLUGINS = [remarkGfm];

/*
 * Every override drops react-markdown's `node` prop before spreading: it is an AST object, and
 * React would try to write it onto the DOM element and warn on every render.
 */
const COMPACT_COMPONENTS: Components = {
  h1: ({ node: _node, ...p }) => <h1 {...p} className="mb-1 mt-2 text-sm font-semibold text-foreground first:mt-0" />, // design-lint-ignore heading markdown body copy, sized to the compact text around it
  h2: ({ node: _node, ...p }) => <h2 {...p} className="mb-1 mt-2 text-sm font-semibold text-foreground first:mt-0" />, // design-lint-ignore heading markdown body copy, sized to the compact text around it
  h3: ({ node: _node, ...p }) => <h3 {...p} className="mb-1 mt-2 text-xs font-semibold text-foreground first:mt-0" />, // design-lint-ignore heading markdown body copy, sized to the compact text around it
  p: ({ node: _node, ...p }) => <p {...p} className="mb-1.5 text-xs text-foreground-secondary" />,
  ul: ({ node: _node, ...p }) => <ul {...p} className="mb-1.5 list-disc space-y-0.5 pl-4 text-xs text-foreground-secondary" />,
  ol: ({ node: _node, ...p }) => <ol {...p} className="mb-1.5 list-decimal space-y-0.5 pl-4 text-xs text-foreground-secondary" />,
  li: ({ node: _node, ...p }) => <li {...p} className="marker:text-muted-foreground" />,
  strong: ({ node: _node, ...p }) => <strong {...p} className="font-semibold text-foreground" />,
  em: ({ node: _node, ...p }) => <em {...p} className="italic" />,
  blockquote: ({ node: _node, ...p }) => <blockquote {...p} className="mb-1.5 border-l-2 border-border pl-2 text-xs italic text-muted-foreground" />,
  code: ({ node: _node, ...p }) => <code {...p} className="rounded bg-selected px-1 py-px font-mono text-xs text-foreground-secondary" />,
  pre: ({ node: _node, ...p }) => <pre {...p} className="mb-1.5 overflow-hidden rounded bg-subtle p-2 text-xs text-foreground-secondary" />,
  hr: () => <hr className="my-2 border-border" />,
  // A link in a preview is decoration, not navigation: the whole card already goes somewhere, and a
  // nested anchor inside it is both invalid markup and a second click target nobody aimed at.
  a: ({ node: _node, href: _href, ...p }) => <span {...p} className="text-foreground-secondary underline decoration-muted-foreground underline-offset-2" />,
  img: ({ node: _node, ...p }) => (
    <img
      {...p}
      loading="lazy"
      alt={p.alt ?? ''}
      className="mb-1.5 h-20 w-full rounded object-cover"
    />
  ),
  table: ({ node: _node, ...p }) => <table {...p} className="mb-1.5 w-full border-collapse text-xs text-foreground-secondary" />,
  th: ({ node: _node, ...p }) => <th {...p} className="border-b border-border px-1 py-0.5 text-left font-medium text-foreground-secondary" />,
  td: ({ node: _node, ...p }) => <td {...p} className="border-b border-border px-1 py-0.5" />,
};

export interface MarkdownProps {
  children: string;
  variant?: 'plain' | 'compact';
  /** Render inline HTML, sanitized. Required for AI answers and scraped pages that carry HTML. */
  rawHtml?: boolean;
  /** Element overrides (plain variant), e.g. brand highlighting. */
  components?: Components;
  /** Wrapper classes (compact variant). */
  className?: string;
}

export function Markdown({ children, variant = 'plain', rawHtml = false, components, className }: MarkdownProps) {
  const rehypePlugins = rawHtml ? safeRawHtmlPlugins : undefined;
  if (variant === 'compact') {
    return (
      <div className={cn('[&>*:last-child]:mb-0', className)}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={rehypePlugins} components={COMPACT_COMPONENTS}>{children}</ReactMarkdown>
      </div>
    );
  }
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={rehypePlugins} components={components}>{children}</ReactMarkdown>
  );
}
