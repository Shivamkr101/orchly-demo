import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import puppeteer, { type Browser } from 'puppeteer-core';
import { convertContentForPublishing } from '../../src/lib/publishers/content-converter';
import { api, clearDebugLog, connect, MOCK_FROM_WP, orchlyNotices, SITE, unique, logInAsAdmin } from './helpers';

const CHROME = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
].find((p): p is string => !!p && fs.existsSync(p));

/** Everything Orchly documents contain, in the shape the Orchly editor stores it. */
const EDITOR_HTML = [
  '<h1>Document title</h1>',
  '<p>Intro with <strong>bold</strong>, <em>italic</em>, <u>underline</u>, <code>code</code> and <a href="https://wordpress.org/">a link</a>.</p>',
  '<h2>Installing a Plugin</h2>',
  '<ol class="tight" data-tight="true"><li><p>Log into your WordPress admin panel</p></li><li><p>Navigate to Plugins &gt; Add New</p></li><li><p>Click "Install Now"</p></li></ol>',
  '<h3>Nested</h3>',
  '<ul><li><p>Outer</p><ul><li><p>Inner one</p></li><li><p>Inner two</p></li></ul></li><li><p>Second</p></li></ul>',
  '<table style="min-width: 50px"><colgroup><col><col></colgroup><tbody><tr><th colspan="1" rowspan="1"><p>Plugin</p></th><th colspan="1" rowspan="1"><p>Use</p></th></tr><tr><td colspan="1" rowspan="1"><p>Yoast</p></td><td colspan="1" rowspan="1"><p>SEO</p></td></tr></tbody></table>',
  '<blockquote><p>Keep plugins updated.</p></blockquote>',
  '<pre><code>wp plugin list --status=active</code></pre>',
  '<hr>',
  `<p><img src="${SITE}/wp-includes/images/w-logo-blue.png" alt="WordPress logo"></p>`,
].join('');

const MARKDOWN = [
  '# Document title',
  '',
  'Intro with **bold** and a [link](https://wordpress.org/).',
  '',
  '## Steps',
  '',
  '1. First',
  '',
  '2. Second',
  '',
  '- Bullet',
  '- Another',
  '',
  '| Plugin | Use |',
  '| --- | --- |',
  '| Yoast | SEO |',
  '',
  '> A quote',
  '',
  '```',
  'wp plugin list',
  '```',
  '',
  '---',
].join('\n');

interface BlockReport {
  name: string;
  valid: boolean;
  id?: number;
  url?: string;
}

/**
 * The block editor re-renders every block from its attributes and flags any whose stored markup
 * differs as invalid ("This block contains unexpected or invalid content"). This opens what Orchly
 * published in the real editor and reads that verdict for every block.
 */
describe.skipIf(!CHROME)('content published from Orchly in the block editor', () => {
  let browser: Browser;

  beforeAll(async () => {
    clearDebugLog();
    await connect();
    browser = await puppeteer.launch({ executablePath: CHROME!, headless: true, args: ['--no-sandbox'] });
    await logInAsAdmin(browser);
  });

  afterAll(async () => {
    await browser?.close();
    expect(orchlyNotices()).toEqual([]);
  });

  async function blocksInEditor(content: string, title: string, sideload = false): Promise<BlockReport[]> {
    const { json: post } = await api('POST', 'content', { type: 'post', title, content, status: 'draft', sideload_images: sideload });
    const page = await browser.newPage();
    try {
      await page.goto(`${SITE}/wp-admin/post.php?post=${post.id}&action=edit`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => ((window as any).wp?.data?.select('core/block-editor')?.getBlocks()?.length ?? 0) > 0,
        { timeout: 90_000 },
      );
      return await page.evaluate(() => {
        const walk = (blocks: any[]): { name: string; valid: boolean; id?: number; url?: string }[] =>
          blocks.flatMap((b) => [
            { name: b.name, valid: b.isValid !== false, id: b.attributes?.id, url: b.attributes?.url },
            ...walk(b.innerBlocks ?? []),
          ]);
        return walk((window as any).wp.data.select('core/block-editor').getBlocks());
      });
    } finally {
      await page.close();
    }
  }

  const names = (report: BlockReport[]) => report.map((b) => b.name);

  it('opens editor HTML as valid blocks, with lists as lists and the title H1 left out', async () => {
    const report = await blocksInEditor(convertContentForPublishing(EDITOR_HTML, 'wordpress'), 'Gutenberg from editor HTML');
    expect(report.filter((b) => !b.valid)).toEqual([]);
    expect(names(report)).not.toContain('core/freeform');
    expect(names(report).filter((n) => n === 'core/list')).toHaveLength(3);
    expect(names(report).filter((n) => n === 'core/list-item')).toHaveLength(7);
    expect(names(report)).toEqual(expect.arrayContaining(['core/table', 'core/quote', 'core/code', 'core/separator', 'core/image']));
    expect(names(report).filter((n) => n === 'core/heading')).toHaveLength(2);
  });

  it('imports external images into the media library and links their blocks to the attachments', async () => {
    const external = `${MOCK_FROM_WP}/img/${unique('article')}.png`;
    const markdown = `Intro paragraph.\n\n![A chart](${external})\n\nAfter the image.`;
    const report = await blocksInEditor(convertContentForPublishing(markdown, 'wordpress'), 'Gutenberg with an image', true);
    expect(report.filter((b) => !b.valid)).toEqual([]);
    const images = report.filter((b) => b.name === 'core/image');
    expect(images).toHaveLength(1);
    expect(images[0].url).toContain(`${SITE}/wp-content/uploads/`);
    expect(images[0].id).toBeGreaterThan(0);
  });

  it('opens markdown as valid blocks too, with a loose list kept as one list', async () => {
    const report = await blocksInEditor(convertContentForPublishing(MARKDOWN, 'wordpress'), 'Gutenberg from markdown');
    expect(report.filter((b) => !b.valid)).toEqual([]);
    expect(names(report).filter((n) => n === 'core/list')).toHaveLength(2);
    expect(names(report).filter((n) => n === 'core/list-item')).toHaveLength(4);
    expect(names(report)).toEqual(expect.arrayContaining(['core/table', 'core/quote', 'core/code', 'core/separator']));
  });
});
