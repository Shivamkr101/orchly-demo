/**
 * A headless Chromium for server code: CHROME_PATH (the Docker image's bundled Chromium),
 * @sparticuz/chromium on Vercel, or a local Chrome in development. Cloudflare Workers have no
 * Chromium; there it is a Browser Rendering session from the BROWSER binding (wrangler.jsonc).
 */
import fs from 'node:fs';
import puppeteer, { type Browser } from 'puppeteer-core';
import { onWorkers } from '@/lib/runtime';

export type { Browser } from 'puppeteer-core';

export class BrowserUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrowserUnavailableError';
  }
}

const LOCAL_CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

/** Long enough for a slow chart page to answer a screenshot. */
const PROTOCOL_TIMEOUT_MS = 180_000;
const NODE_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'];

/** How long an idle Browser Rendering session stays open for the next request to reuse. */
const WORKERS_KEEP_ALIVE_MS = 5 * 60_000;

let shared: Promise<Browser> | null = null;

/**
 * A Browser Rendering session: an idle one left open by an earlier request if there is one, else a
 * new one. A Worker cannot hold a socket across requests, so each request connects afresh and
 * disconnects in releaseBrowser; only a disconnected session can be picked up again. The session
 * closes itself after WORKERS_KEEP_ALIVE_MS without use.
 */
async function connectOnWorkers(): Promise<Browser> {
  const { getCloudflareContext } = await import('@opennextjs/cloudflare');
  const binding = (await getCloudflareContext({ async: true })).env.BROWSER;
  if (!binding) throw new BrowserUnavailableError('This Cloudflare deploy has no BROWSER binding (Browser Rendering).');

  const workers = (await import('@cloudflare/puppeteer')).default;
  const idle = (await workers.sessions(binding)).find((s) => !s.connectionId);
  const browser = idle
    ? await workers.connect(binding, idle.sessionId).catch(() => workers.launch(binding, { keep_alive: WORKERS_KEEP_ALIVE_MS }))
    : await workers.launch(binding, { keep_alive: WORKERS_KEEP_ALIVE_MS });
  // Cloudflare's fork of puppeteer-core: the same Browser and Page API, typed from its own copy.
  return browser as unknown as Browser;
}

async function launch(): Promise<Browser> {
  const configured = process.env.CHROME_PATH?.trim();
  if (configured) {
    return puppeteer.launch({ executablePath: configured, headless: true, args: NODE_ARGS, protocolTimeout: PROTOCOL_TIMEOUT_MS });
  }

  // Its Chromium is a Linux build; `vercel env pull` also sets VERCEL=1 on developers' machines.
  if (process.env.VERCEL === '1' && process.platform === 'linux') {
    const chromium = (await import('@sparticuz/chromium')).default;
    return puppeteer.launch({
      executablePath: await chromium.executablePath(),
      args: chromium.args,
      headless: true,
      protocolTimeout: PROTOCOL_TIMEOUT_MS,
    });
  }

  const local = LOCAL_CHROME.find((p) => fs.existsSync(p));
  if (!local) throw new BrowserUnavailableError('No Chrome found. Install Chrome or set CHROME_PATH to a Chromium binary.');
  return puppeteer.launch({ executablePath: local, headless: true, args: NODE_ARGS, protocolTimeout: PROTOCOL_TIMEOUT_MS });
}

/**
 * The process's browser, launched on first use and reused after: a launch costs seconds, and on
 * Vercel a warm function serves the next request with the same one. A browser that has died is
 * replaced on the next call. On Workers the reuse is of the remote session instead.
 */
export async function launchBrowser(): Promise<Browser> {
  if (onWorkers()) return connectOnWorkers();
  if (shared) {
    const browser = await shared.catch(() => null);
    if (browser?.connected) return browser;
  }
  shared = launch();
  shared.catch(() => {
    shared = null;
  });
  return shared;
}

/**
 * Hands the browser back once a request is done with it. On Workers this disconnects, so the next
 * request can reuse the session; elsewhere the process keeps its browser for the next call.
 */
export async function releaseBrowser(browser: Browser): Promise<void> {
  if (!onWorkers()) return;
  // A session that failed to disconnect still closes itself after its keep-alive.
  await browser.disconnect().catch(() => {});
}
