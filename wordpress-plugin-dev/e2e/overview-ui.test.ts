import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { api, clearDebugLog, connect, KEY, mockConfig, mockReset, orchlyNotices, php, SITE, logInAsAdmin } from './helpers';

/** What the site's change log counts, the source of both content cards. */
const contentCounts = (): { published: number; updated: number } =>
  JSON.parse(php(`echo wp_json_encode(Orchly\\Changes\\ChangeLog::publish_counts(30));`));
const shown = (n: number) => n.toLocaleString('en-US');

const CHROME = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
].find((p): p is string => !!p && fs.existsSync(p));

/** The Overview in a real browser: what the script draws from the stats the mock returns. */
describe.skipIf(!CHROME)('Overview numbers in the browser', () => {
  let browser: Browser;
  let page: Page;
  const errors: string[] = [];

  beforeAll(async () => {
    clearDebugLog();
    await connect();
    await mockReset({ key: KEY });
    php(`delete_option('orchly_stats_last'); delete_transient('orchly_stats');`);
    browser = await puppeteer.launch({ executablePath: CHROME!, headless: true, args: ['--no-sandbox'] });
    await logInAsAdmin(browser);
    page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.setViewport({ width: 1400, height: 1000 });
  });

  afterAll(async () => {
    await mockConfig({ statsStatus: 200 });
    await browser?.close();
    expect(orchlyNotices()).toEqual([]);
  });

  const overview = async () => {
    // What the page did, so a timeout says why the cards never drew.
    const seen: string[] = [];
    const onConsole = (m: { type(): string; text(): string }) => { if (m.type() === 'error' || m.type() === 'warn') seen.push(`console ${m.type()}: ${m.text()}`); };
    const onFailed = (r: { url(): string; failure(): { errorText: string } | null }) => seen.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ''}`);
    const onResponse = (r: { url(): string; status(): number }) => { if (r.status() >= 400) seen.push(`HTTP ${r.status()}: ${r.url()}`); };
    page.on('console', onConsole);
    page.on('requestfailed', onFailed);
    page.on('response', onResponse);
    try {
      await page.goto(`${SITE}/wp-admin/admin.php?page=orchly&tab=overview`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelectorAll('.o-platform:not(.is-skeleton)').length > 0, { timeout: 30_000 });
    } catch (err) {
      const where = await page.evaluate(() => `${location.href} | ${document.title} | ${document.body?.innerText.slice(0, 300).replace(/\s+/g, ' ')}`).catch(() => 'page unreadable');
      throw new Error(`Overview never drew its cards. Page: ${where}\n${seen.join('\n') || 'no console errors or failed requests'}`, { cause: err });
    } finally {
      page.off('console', onConsole);
      page.off('requestfailed', onFailed);
      page.off('response', onResponse);
    }
  };

  it('draws All platforms, one card per platform, Others, the chart, and the content card', async () => {
    await overview();
    const view = await page.evaluate(() => ({
      cards: [...document.querySelectorAll('.o-platform')].map((c) => ({
        name: c.querySelector('.o-platform__name')?.textContent,
        numbers: [...c.querySelectorAll('.o-platform__number')].map((n) => n.textContent),
      })),
      chartPaths: document.querySelectorAll('[data-orchly-chart] path').length,
      chartHidden: (document.querySelector('[data-orchly-chart]') as HTMLElement).hidden,
      published: document.querySelector('[data-stat="published"] [data-value]')?.textContent,
      updated: document.querySelector('[data-stat="updated"] [data-value]')?.textContent,
      tips: document.querySelectorAll('[data-orchly-stats] .o-info, [data-stat] .o-info').length,
      link: (document.querySelector('[data-orchly-stats-link]') as HTMLAnchorElement).hidden,
    }));
    expect(view.cards).toEqual([
      { name: 'All platforms', numbers: ['1,234', '56'] },
      { name: 'ChatGPT', numbers: ['800', '40'] },
      { name: 'Claude', numbers: ['300', '10'] },
      { name: 'Others', numbers: ['134', '6'] },
    ]);
    expect(view.chartHidden).toBe(false);
    expect(view.chartPaths).toBe(4);
    const counts = contentCounts();
    expect(view.published).toBe(shown(counts.published));
    expect(view.updated).toBe(shown(counts.updated));
    expect(view.tips).toBe(4);
    expect(view.link).toBe(false);
    expect(errors).toEqual([]);
  });

  it('counts each create and each update exactly, one per Orchly write', async () => {
    const before = contentCounts();
    const { json: post } = await api('POST', 'content', { type: 'post', title: 'Counted', content: '<p>x</p>', status: 'draft' });
    await api('POST', `content/${post.id}`, { excerpt: 'First update' });
    await api('POST', `content/${post.id}`, { excerpt: 'Second update' });
    const after = contentCounts();
    expect(after).toEqual({ published: before.published + 1, updated: before.updated + 2 });

    await overview();
    await page.waitForFunction(
      (expected) => document.querySelector('[data-stat="updated"] [data-value]')?.textContent === expected,
      { timeout: 30_000 },
      shown(after.updated),
    );
    expect(await page.$eval('[data-stat="published"] [data-value]', (n) => n.textContent)).toBe(shown(after.published));
  });

  it('keeps the last numbers on screen, marked stale, when Orchly does not answer', async () => {
    php(`delete_transient('orchly_stats');`);
    await mockConfig({ statsStatus: 503 });
    await overview();
    await page.waitForFunction(() => !(document.querySelector('[data-orchly-stats-note]') as HTMLElement).hidden, { timeout: 30_000 });
    const note = await page.$eval('[data-orchly-stats-note]', (n) => n.textContent);
    expect(note).toMatch(/^Orchly did not respond, so these are the numbers from /);
    expect(await page.$$eval('.o-platform', (cards) => cards.length)).toBe(4);
    expect(errors).toEqual([]);
  });
});
