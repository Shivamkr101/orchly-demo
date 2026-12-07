import { describe, expect, it } from 'vitest';
import { convertContentForPublishing, htmlToGutenberg, markdownToGutenberg, markdownToHtml } from '../content-converter';

const count = (s: string, needle: string) => s.split(needle).length - 1;

/** Every block comment that opens is closed, in order. */
function expectBalanced(blocks: string) {
  const stack: string[] = [];
  for (const m of blocks.matchAll(/<!-- (\/?)wp:([a-z-]+)[^>]*?(\/?)-->/g)) {
    if (m[3]) continue;
    if (m[1]) expect(stack.pop()).toBe(m[2]);
    else stack.push(m[2]);
  }
  expect(stack).toEqual([]);
}

/** The shape the Orchly editor stores: list items and table cells wrap their text in <p>. */
const EDITOR_HTML = [
  '<h1>How to Use WordPress Plugins</h1>',
  '<p>Plugins extend <strong>WordPress</strong>. See <a href="https://wordpress.org/plugins/">the directory</a>.</p>',
  '<h2>Installing a Plugin</h2>',
  '<p><strong>From the WordPress Dashboard:</strong></p>',
  '<ol class="tight" data-tight="true"><li><p>Log into your WordPress admin panel</p></li><li><p>Navigate to Plugins &gt; Add New</p></li><li><p>Search for the plugin</p></li><li><p>Click "Install Now"</p></li><li><p>Wait for the installation to complete</p></li></ol>',
  '<ul><li><p>Outer</p><ul><li><p>Inner one</p></li><li><p>Inner two</p></li></ul></li><li><p>Second</p></li></ul>',
  '<table style="min-width: 50px"><colgroup><col><col></colgroup><tbody><tr><th colspan="1" rowspan="1"><p>Plugin</p></th><th colspan="1" rowspan="1"><p>Use</p></th></tr><tr><td colspan="1" rowspan="1"><p>Yoast</p></td><td colspan="2" rowspan="1"><p>SEO</p></td></tr></tbody></table>',
  '<blockquote><p>Keep plugins updated.</p><ul><li><p>Security</p></li></ul></blockquote>',
  '<pre><code>wp plugin install akismet &amp;&amp; wp plugin activate akismet</code></pre>',
  '<hr>',
  '<p><img src="https://example.com/a.png" alt="Screenshot"></p>',
  '<div class="callout"><p>Kept as written</p></div>',
].join('');

describe('htmlToGutenberg', () => {
  const out = htmlToGutenberg(EDITOR_HTML);

  it('turns an editor list into one list block, one list item per <li>, with no stray paragraphs', () => {
    const ol = out.slice(out.indexOf('<!-- wp:list {"ordered":true} -->'), out.indexOf('<!-- /wp:list -->') + 17);
    expect(ol).toContain('<ol class="wp-block-list">');
    expect(count(ol, '<!-- wp:list-item -->')).toBe(5);
    expect(ol).toContain('<li>Log into your WordPress admin panel</li>');
    expect(ol).not.toContain('<p>');
    expect(out).not.toContain('<!-- wp:paragraph -->\n<p>Log into your WordPress admin panel</p>');
  });

  it('keeps a nested list inside its list item', () => {
    expect(out).toContain('<li>Outer<!-- wp:list -->\n<ul class="wp-block-list"><!-- wp:list-item -->\n<li>Inner one</li>');
  });

  it('builds a table with a head row, no colgroup, and no paragraphs in cells', () => {
    const table = out.slice(out.indexOf('<!-- wp:table {"hasFixedLayout":true} -->'), out.indexOf('<!-- /wp:table -->'));
    expect(table).toContain('<table class="has-fixed-layout"><thead><tr><th>Plugin</th><th>Use</th></tr></thead>');
    expect(table).toContain('<td colspan="2">SEO</td>');
    expect(table).not.toMatch(/colgroup|<p>/);
  });

  it('converts headings, quotes with inner blocks, code, separators, images, and keeps unknown elements', () => {
    expect(out).toContain('<!-- wp:heading {"level":2} -->\n<h2 class="wp-block-heading">Installing a Plugin</h2>');
    expect(out).toContain('<blockquote class="wp-block-quote"><!-- wp:paragraph -->\n<p>Keep plugins updated.</p>');
    expect(out).toContain('<pre class="wp-block-code"><code>wp plugin install akismet &amp;&amp; wp plugin activate akismet</code></pre>');
    expect(out).toContain('<hr class="wp-block-separator has-alpha-channel-opacity"/>');
    expect(out).toContain('<!-- wp:image -->\n<figure class="wp-block-image"><img src="https://example.com/a.png" alt="Screenshot"/></figure>');
    expect(out).toContain('<!-- wp:html -->\n<div class="callout"><p>Kept as written</p></div>');
    expectBalanced(out);
  });

  it('drops only a heading 1 that opens the document, when asked', () => {
    expect(out.startsWith('<!-- wp:heading {"level":1} -->')).toBe(true);
    const wp = convertContentForPublishing(EDITOR_HTML, 'wordpress');
    expect(wp).not.toContain('How to Use WordPress Plugins</h1>');
    expect(wp.startsWith('<!-- wp:paragraph -->')).toBe(true);
    expect(htmlToGutenberg('<p>Intro</p><h1>Later</h1>', { dropLeadingH1: true })).toContain('<h1 class="wp-block-heading">Later</h1>');
  });
});

describe('markdown', () => {
  it('keeps a loose list, with blank lines between items, as one list and preserves its start number', () => {
    const html = markdownToHtml('3. Three\n\n4. Four\n\n5. Five\n\nAfter');
    expect(count(html, '<ol')).toBe(1);
    expect(html).toContain('<ol start="3">');
    expect(html).toContain('<p>After</p>');
    const blocks = markdownToGutenberg('3. Three\n\n4. Four');
    expect(blocks).toContain('<!-- wp:list {"ordered":true,"start":3} -->\n<ol class="wp-block-list" start="3">');
  });

  it('joins consecutive lines into one paragraph', () => {
    expect(markdownToHtml('One line\nsecond line\n\nNew paragraph')).toBe('<p>One line second line</p>\n<p>New paragraph</p>');
  });

  it('gives the same list blocks from markdown as from editor HTML', () => {
    const fromMarkdown = convertContentForPublishing('## Steps\n\n1. First\n2. Second', 'wordpress');
    expect(fromMarkdown).toContain('<!-- wp:heading {"level":2} -->');
    expect(count(fromMarkdown, '<!-- wp:list-item -->')).toBe(2);
    expectBalanced(fromMarkdown);
  });
});
