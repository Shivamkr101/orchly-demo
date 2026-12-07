/**
 * Content Format Converter for Publishing Platforms
 * Converts markdown/HTML to platform-specific formats:
 * - WordPress: Gutenberg blocks
 * - Webflow: Rich HTML
 * - Ghost: HTML (with proper structure)
 */

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');

/**
 * Process inline markdown formatting (images, links, bold, italic, code).
 *
 * Code spans, images and links are lifted out first and put back at the end, and the order is not
 * cosmetic:
 *   - An image is `![alt](url)`, which the link pattern also matches. Running links first left a
 *     stray "!" and an <a> where the picture should have been, so every inline image in an article
 *     reached the CMS as a broken link.
 *   - Emphasis must never run over a URL. Asset URLs routinely contain underscores
 *     (`ai-image-1783693874897_2x.webp`), and `_..._` italics turned the middle of one into <em>,
 *     producing a link that 404s.
 */
function processInlineMarkdown(text: string): string {
  const held: string[] = [];
  const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;

  let out = text
    // Code first: nothing inside a code span is markdown.
    .replace(/`([^`]+)`/g, (_m, code) => hold(`<code>${escapeHtml(code)}</code>`))
    .replace(/!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_m, alt, src) =>
      hold(`<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"/>`))
    .replace(/\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_m, label, href) =>
      hold(`<a href="${escapeAttr(href)}">${label}</a>`));

  out = out
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    // Emphasis only at a word boundary, so snake_case and 2*3 survive.
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?![\w*])/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\n]+)_(?![\w_])/g, '$1<em>$2</em>');

  // NUL-delimited placeholders, chosen because they cannot occur in real content.
  // eslint-disable-next-line no-control-regex
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => held[Number(i)] ?? '');
}

/**
 * Repairs for the markdown that agents actually emit.
 *
 * An image is meant to own its line, but what routinely arrives is the next block glued straight
 * onto it: "![alt](url)Tracking outbound links in GA4..." or "![alt](url)### How to Enable". Every
 * markdown reader, ours included, sees one paragraph, so the article's opening paragraph became
 * part of the image line and a section heading published as body text. Splitting at the closing
 * parenthesis costs nothing when the image already stands alone, since there is nothing after it.
 *
 * The optional backslash goes with it: an escaped "\###" immediately after an image is the same
 * glue artifact, not somebody asking for a literal hash.
 */
function normalizeMarkdown(markdown: string): string {
  return markdown.replace(
    /(!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\))[ \t]*\\?(?=[^\s\\])/g,
    '$1\n\n',
  );
}

/**
 * A markdown table starting at `lines[start]`, or null.
 *
 * Tables are the one block markdown writes with no wrapping token, so they have to be recognised by
 * shape: a header row of pipes followed by a `|---|---|` separator. Without this every row fell
 * through to the paragraph branch and the table published as a run of pipe characters.
 */
function parseMarkdownTable(
  lines: string[],
  start: number,
): { html: string; next: number } | null {
  const cells = (row: string) =>
    row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  const header = lines[start]?.trim() ?? '';
  const divider = lines[start + 1]?.trim() ?? '';
  if (!header.includes('|')) return null;
  if (!/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(divider)) return null;

  const head = cells(header);
  const rows: string[][] = [];
  let i = start + 2;
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || !line.includes('|')) break;
    rows.push(cells(line));
  }

  const th = head.map((c) => `<th>${processInlineMarkdown(c)}</th>`).join('');
  const tb = rows
    .map((r) => `<tr>${r.map((c) => `<td>${processInlineMarkdown(c)}</td>`).join('')}</tr>`)
    .join('');
  return { html: `<table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>`, next: i };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// HTML to Gutenberg
// ─────────────────────────────────────────────────────────────────────────────────────────────

/*
 * The editor stores HTML the way ProseMirror writes it: every list item and table cell wraps its
 * text in a <p>. Splitting the document before every <p> would cut lists and tables into
 * fragments, so the HTML is parsed into a tree first and blocks are built from top-level nodes. The block
 * markup is what WordPress 6.9 itself saves (`wp-block-list` lists holding `core/list-item` blocks,
 * quotes holding paragraph blocks, `has-fixed-layout` tables), because the block editor re-renders
 * each block from its attributes and marks anything that differs as invalid.
 */

interface HElement {
  tag: string;
  rawAttrs: string;
  attrs: Record<string, string>;
  children: HNode[];
}
type HNode = HElement | string;

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'table', 'hr', 'img', 'figure',
  'div', 'section', 'article', 'header', 'footer', 'aside', 'nav', 'details', 'iframe', 'video', 'audio', 'form',
]);

const isElement = (node: HNode | undefined, tag?: string): node is HElement =>
  !!node && typeof node !== 'string' && (!tag || node.tag === tag);

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return attrs;
}

/** A forgiving HTML tree: comments dropped, void elements closed, unmatched closing tags ignored. */
function parseHtml(html: string): HNode[] {
  const root: HElement = { tag: '#root', rawAttrs: '', attrs: {}, children: [] };
  const stack: HElement[] = [root];
  const top = () => stack[stack.length - 1];
  const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m.index > last) top().children.push(html.slice(last, m.index));
    last = re.lastIndex;
    if (m[0].startsWith('<!--')) continue;
    const tag = m[1].toLowerCase();
    if (m[0].startsWith('</')) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const node: HElement = { tag, rawAttrs: m[2] ?? '', attrs: parseAttrs(m[2] ?? ''), children: [] };
    top().children.push(node);
    if (!VOID_TAGS.has(tag) && !m[3]) stack.push(node);
  }
  if (last < html.length) top().children.push(html.slice(last));
  return root.children;
}

function serialize(node: HNode): string {
  if (typeof node === 'string') return node;
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${node.rawAttrs}/>`;
  return `<${node.tag}${node.rawAttrs}>${node.children.map(serialize).join('')}</${node.tag}>`;
}

const innerHtml = (node: HElement) => node.children.map(serialize).join('');

const hasContent = (nodes: HNode[]) => nodes.some((n) => typeof n !== 'string' || n.trim() !== '');

/** A value taken from a parsed attribute, safe inside double quotes. */
const quoteAttr = (value: string) => value.replace(/"/g, '&quot;');

/**
 * Children with any <p> wrappers removed, several paragraphs joined by line breaks. List items and
 * table cells hold phrasing content in Gutenberg; a <p> inside one is the editor's serialization.
 */
function unwrapParagraphs(nodes: HNode[]): string {
  const parts: HNode[] = [];
  for (const node of nodes) {
    if (isElement(node, 'p')) {
      if (hasContent(parts)) parts.push('<br>');
      parts.push(...node.children);
    } else {
      parts.push(node);
    }
  }
  return parts.map(serialize).join('').trim();
}

const block = (name: string, html: string, attrs?: Record<string, unknown>) =>
  `<!-- wp:${name}${attrs && Object.keys(attrs).length ? ` ${JSON.stringify(attrs)}` : ''} -->\n${html}\n<!-- /wp:${name} -->`;

function imageBlock(src: string, alt: string): string {
  return block('image', `<figure class="wp-block-image"><img src="${quoteAttr(src)}" alt="${quoteAttr(alt)}"/></figure>`);
}

function listBlock(list: HElement): string | null {
  const ordered = list.tag === 'ol';
  const start = ordered && /^\d+$/.test(list.attrs.start ?? '') && Number(list.attrs.start) !== 1 ? Number(list.attrs.start) : undefined;
  const items = list.children.filter((c): c is HElement => isElement(c, 'li')).map(listItemBlock);
  if (!items.length) return null;
  const attrs: Record<string, unknown> = {};
  if (ordered) attrs.ordered = true;
  if (start !== undefined) attrs.start = start;
  const startAttr = start !== undefined ? ` start="${start}"` : '';
  return block('list', `<${list.tag} class="wp-block-list"${startAttr}>${items.join('\n\n')}</${list.tag}>`, attrs);
}

function listItemBlock(item: HElement): string {
  const nested: string[] = [];
  const content: HNode[] = [];
  for (const child of item.children) {
    if (isElement(child) && (child.tag === 'ul' || child.tag === 'ol')) {
      const inner = listBlock(child);
      if (inner) nested.push(inner);
    } else {
      content.push(child);
    }
  }
  return block('list-item', `<li>${unwrapParagraphs(content)}${nested.join('')}</li>`);
}

interface TableCell {
  tag: 'td' | 'th';
  html: string;
  colspan: number;
  rowspan: number;
}

function tableBlock(table: HElement): string | null {
  const head: TableCell[][] = [];
  const body: TableCell[][] = [];
  const foot: TableCell[][] = [];
  const readRow = (tr: HElement): TableCell[] =>
    tr.children
      .filter((c): c is HElement => isElement(c, 'td') || isElement(c, 'th'))
      .map((cell) => ({
        tag: cell.tag as 'td' | 'th',
        html: unwrapParagraphs(cell.children),
        colspan: Number(cell.attrs.colspan) || 1,
        rowspan: Number(cell.attrs.rowspan) || 1,
      }));
  const readSection = (section: HElement, into: TableCell[][]) => {
    for (const tr of section.children) if (isElement(tr, 'tr')) into.push(readRow(tr));
  };
  for (const child of table.children) {
    if (isElement(child, 'thead')) readSection(child, head);
    else if (isElement(child, 'tbody')) readSection(child, body);
    else if (isElement(child, 'tfoot')) readSection(child, foot);
    else if (isElement(child, 'tr')) body.push(readRow(child));
  }
  // The editor writes a header row as <th> cells at the top of <tbody>; Gutenberg keeps it in <thead>.
  if (!head.length && body.length && body[0].length && body[0].every((c) => c.tag === 'th')) head.push(body.shift()!);
  if (!head.length && !body.length && !foot.length) return null;

  const cellHtml = (c: TableCell) =>
    `<${c.tag}${c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}>${c.html}</${c.tag}>`;
  const section = (tag: string, rows: TableCell[][]) =>
    rows.length ? `<${tag}>${rows.map((r) => `<tr>${r.map(cellHtml).join('')}</tr>`).join('')}</${tag}>` : '';
  // Fixed layout became the default in WordPress 6.6; older editors need the attribute to accept the class.
  return block(
    'table',
    `<figure class="wp-block-table"><table class="has-fixed-layout">${section('thead', head)}${section('tbody', body)}${section('tfoot', foot)}</table></figure>`,
    { hasFixedLayout: true },
  );
}

/** Blocks for one top-level element. Null when it carries nothing. */
function blockFor(node: HElement): string | null {
  switch (node.tag) {
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
      const html = innerHtml(node).trim();
      const level = Number(node.tag[1]);
      return html ? block('heading', `<${node.tag} class="wp-block-heading">${html}</${node.tag}>`, { level }) : null;
    }
    case 'p': {
      const meaningful = node.children.filter((c) => typeof c !== 'string' || c.trim() !== '');
      // An image the editor stored on its own line is a picture, not a paragraph of one image.
      if (meaningful.length === 1 && isElement(meaningful[0], 'img')) {
        return imageBlock(meaningful[0].attrs.src ?? '', meaningful[0].attrs.alt ?? '');
      }
      const html = innerHtml(node).trim();
      return html ? block('paragraph', `<p>${html}</p>`) : null;
    }
    case 'ul':
    case 'ol':
      return listBlock(node);
    case 'blockquote': {
      const inner = blocksFrom(node.children);
      return inner.length ? block('quote', `<blockquote class="wp-block-quote">${inner.join('\n\n')}</blockquote>`) : null;
    }
    case 'pre': {
      const code = node.children.find((c): c is HElement => isElement(c, 'code'));
      return block('code', `<pre class="wp-block-code"><code>${code ? innerHtml(code) : innerHtml(node)}</code></pre>`);
    }
    case 'table':
      return tableBlock(node);
    case 'hr':
      return block('separator', '<hr class="wp-block-separator has-alpha-channel-opacity"/>');
    case 'img':
      return node.attrs.src ? imageBlock(node.attrs.src, node.attrs.alt ?? '') : null;
    case 'figure': {
      const table = node.children.find((c): c is HElement => isElement(c, 'table'));
      if (table) return tableBlock(table);
      const img = node.children.find((c): c is HElement => isElement(c, 'img'));
      const caption = node.children.some((c) => isElement(c, 'figcaption'));
      if (img && !caption && img.attrs.src) return imageBlock(img.attrs.src, img.attrs.alt ?? '');
      break;
    }
  }
  // Anything else is kept exactly as written rather than dropped.
  return block('html', serialize(node));
}

function blocksFrom(nodes: HNode[]): string[] {
  const blocks: string[] = [];
  let inline: HNode[] = [];
  const flushInline = () => {
    const html = inline.map(serialize).join('').trim();
    if (html) blocks.push(block('paragraph', `<p>${html}</p>`));
    inline = [];
  };
  for (const node of nodes) {
    if (!isElement(node) || !BLOCK_TAGS.has(node.tag)) {
      inline.push(node);
      continue;
    }
    flushInline();
    const converted = blockFor(node);
    if (converted) blocks.push(converted);
  }
  flushInline();
  return blocks;
}

export interface GutenbergOptions {
  /**
   * Drop a heading 1 that opens the document. Documents conventionally start with their title as
   * `# Title`, and WordPress prints the post title as the page's H1, so publishing it again gives
   * the page two H1s.
   */
  dropLeadingH1?: boolean;
}

/**
 * Convert HTML to WordPress Gutenberg blocks.
 */
export function htmlToGutenberg(html: string, options: GutenbergOptions = {}): string {
  const blocks = blocksFrom(parseHtml((html ?? '').replace(/\r\n/g, '\n')));
  if (options.dropLeadingH1 && blocks[0]?.startsWith('<!-- wp:heading {"level":1} -->')) blocks.shift();
  return blocks.join('\n\n');
}

/**
 * Convert Markdown to WordPress Gutenberg blocks, through the same HTML path so both sources give
 * identical, valid block markup.
 */
export function markdownToGutenberg(markdown: string, options: GutenbergOptions = {}): string {
  return htmlToGutenberg(markdownToHtml(markdown), options);
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Markdown to HTML
// ─────────────────────────────────────────────────────────────────────────────────────────────

const ORDERED_ITEM = /^(\d+)\.\s+(.+)$/;
const UNORDERED_ITEM = /^[-*+]\s+(.+)$/;

/**
 * Convert Markdown to HTML for Webflow/Ghost, and on the way to Gutenberg.
 */
export function markdownToHtml(markdown: string): string {
  const lines = normalizeMarkdown(markdown).split('\n');
  const htmlLines: string[] = [];
  let paragraph: string[] = [];
  let inCodeBlock = false;
  let codeBlockContent: string[] = [];
  let inList = false;
  let listItems: string[] = [];
  let listType = 'ul';
  let listStart = 1;
  let inBlockquote = false;
  let blockquoteContent: string[] = [];

  // Consecutive lines of prose are one paragraph, as in every markdown reader.
  const flushParagraph = () => {
    if (paragraph.length > 0) {
      htmlLines.push(`<p>${processInlineMarkdown(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };

  const flushList = () => {
    if (listItems.length > 0) {
      const listContent = listItems.map(item => `  <li>${processInlineMarkdown(item)}</li>`).join('\n');
      const start = listType === 'ol' && listStart !== 1 ? ` start="${listStart}"` : '';
      htmlLines.push(`<${listType}${start}>\n${listContent}\n</${listType}>`);
      listItems = [];
      inList = false;
    }
  };

  const flushCodeBlock = () => {
    if (codeBlockContent.length > 0) {
      const code = codeBlockContent.join('\n').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      htmlLines.push(`<pre><code>${code}</code></pre>`);
      codeBlockContent = [];
      inCodeBlock = false;
    }
  };

  const flushBlockquote = () => {
    if (blockquoteContent.length > 0) {
      /*
       * Markdown allows a list inside a blockquote, and agents write TL;DR blocks exactly that way
       * ("> - point"). Wrapping each line in <p> flattened them, so the bullets reached the CMS as
       * plain lines of text beginning with a hyphen.
       */
      const bullets = blockquoteContent.filter((l) => /^[-*+]\s+/.test(l));
      const content = bullets.length === blockquoteContent.length
        ? `<ul>${bullets.map((l) => `<li>${processInlineMarkdown(l.replace(/^[-*+]\s+/, ''))}</li>`).join('')}</ul>`
        : blockquoteContent.map(line => `<p>${processInlineMarkdown(line)}</p>`).join('\n');
      htmlLines.push(`<blockquote>\n${content}\n</blockquote>`);
      blockquoteContent = [];
      inBlockquote = false;
    }
  };

  const nextNonEmpty = (from: number) => {
    for (let j = from; j < lines.length; j++) if (lines[j].trim()) return lines[j].trim();
    return '';
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmedLine = line.trim();

    // Code block
    if (trimmedLine.startsWith('```')) {
      if (inCodeBlock) {
        flushCodeBlock();
      } else {
        flushParagraph();
        flushList();
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockContent.push(line);
      continue;
    }

    // Tables, recognised by their header/divider shape rather than a wrapping token.
    if (!inBlockquote && trimmedLine.includes('|')) {
      const table = parseMarkdownTable(lines, idx);
      if (table) {
        flushParagraph();
        flushList();
        htmlLines.push(table.html);
        idx = table.next - 1;
        continue;
      }
    }

    // Blockquote
    if (trimmedLine.startsWith('>')) {
      flushParagraph();
      flushList();
      inBlockquote = true;
      blockquoteContent.push(trimmedLine.substring(1).trim());
      continue;
    } else if (inBlockquote && trimmedLine) {
      blockquoteContent.push(trimmedLine);
      continue;
    } else if (inBlockquote && !trimmedLine) {
      flushBlockquote();
      continue;
    }

    // Empty line. A list stays open across it when the next item belongs to the same list: a
    // "loose" list, with a blank line between items, is still one list.
    if (!trimmedLine) {
      flushParagraph();
      if (inList) {
        const next = nextNonEmpty(idx + 1);
        const continues = listType === 'ol' ? ORDERED_ITEM.test(next) : UNORDERED_ITEM.test(next) && !/^(-{3,}|\*{3,}|_{3,})$/.test(next);
        if (!continues) flushList();
      }
      continue;
    }

    // Headings
    const headingMatch = trimmedLine.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1].length;
      const text = processInlineMarkdown(headingMatch[2]);
      htmlLines.push(`<h${level}>${text}</h${level}>`);
      continue;
    }

    // Images on a line of their own. Images sharing a line with prose are handled inline, by
    // processInlineMarkdown, so neither placement is lost.
    const imageMatch = trimmedLine.match(/^!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)$/);
    if (imageMatch) {
      flushParagraph();
      flushList();
      htmlLines.push(
        `<figure><img src="${escapeAttr(imageMatch[2])}" alt="${escapeAttr(imageMatch[1])}"/></figure>`,
      );
      continue;
    }

    // Horizontal rule
    if (trimmedLine.match(/^(-{3,}|\*{3,}|_{3,})$/)) {
      flushParagraph();
      flushList();
      htmlLines.push('<hr/>');
      continue;
    }

    // Ordered list
    const orderedListMatch = trimmedLine.match(ORDERED_ITEM);
    if (orderedListMatch) {
      flushParagraph();
      if (!inList || listType !== 'ol') {
        flushList();
        inList = true;
        listType = 'ol';
        listStart = Number(orderedListMatch[1]);
      }
      listItems.push(orderedListMatch[2]);
      continue;
    }

    // Unordered list
    const unorderedListMatch = trimmedLine.match(UNORDERED_ITEM);
    if (unorderedListMatch) {
      flushParagraph();
      if (!inList || listType !== 'ul') {
        flushList();
        inList = true;
        listType = 'ul';
      }
      listItems.push(unorderedListMatch[1]);
      continue;
    }

    // Regular paragraph text
    flushList();
    paragraph.push(trimmedLine);
  }

  // Flush remaining content
  flushParagraph();
  flushList();
  flushCodeBlock();
  flushBlockquote();

  return htmlLines.join('\n');
}

/**
 * Is this content already HTML, or is it markdown that we still have to convert?
 *
 * This one predicate decides whether an article gets converted at all. A loose test such as "any
 * '<' followed by a letter, anywhere in the document" calls an article HTML when it merely MENTIONS
 * a tag, which every "paste this snippet before </head>" tutorial does. That article would reach
 * the CMS unconverted, with every heading, list, link and image left as literal markdown.
 *
 * Two rules prevent that:
 *   - Code is not content. Fenced blocks, indented blocks and inline spans are removed first,
 *     because a tag inside them is a thing being talked about, not markup.
 *   - A tag has to open a line to count. Real HTML documents start their blocks; prose that
 *     happens to contain a "<" does not.
 */
function looksLikeHtml(content: string): boolean {
  if (!content) return false;
  const prose = content
    .replace(/```[\s\S]*?(?:```|$)/g, '')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/^(?: {4}|\t).*$/gm, '');
  return /^[ \t]*<(?:p|div|h[1-6]|ul|ol|li|table|thead|tbody|tr|section|article|figure|figcaption|blockquote|pre|img|br|hr|span|a|strong|em)\b[^>]*>/im
    .test(prose);
}

/**
 * Main conversion function - detects format and converts appropriately
 */
export function convertContentForPublishing(
  content: string,
  platform: 'wordpress' | 'webflow' | 'ghost' | 'sanity'
): string {
  const isHtml = looksLikeHtml(content);

  switch (platform) {
    case 'wordpress': {
      // The post title is the page's H1 in WordPress; a document's own "# Title" would be a second.
      const options: GutenbergOptions = { dropLeadingH1: true };
      return isHtml ? htmlToGutenberg(content, options) : markdownToGutenberg(content, options);
    }

    case 'webflow':
    case 'ghost':
    case 'sanity':
      // Webflow, Ghost, and Sanity accept HTML (Sanity converts to Portable Text in handler)
      return isHtml ? content : markdownToHtml(content);

    default:
      return content;
  }
}
