/**
 * The shared report as a PDF: one screenshot per slide, so the PDF looks exactly like the report.
 * The page loads once with every slide on a strip, shifted to each slide in turn: a load per slide
 * fetches the data per slide and runs past the time limit on a large report. Recharts sizes itself
 * after layout, so the page waits for every SVG to hold data and pins charts to pixel sizes first.
 */
import { PDFDocument } from 'pdf-lib';
import { appUrl } from '@/lib/app-url';
import { launchBrowser, releaseBrowser } from '@/lib/browser';
import { log } from '@/lib/log';

const logger = log.child({ route: 'reports/pdf' });

/** Each slide is drawn at 1152x648 (max-w-6xl by h-[648px], 16:9) in the middle of this viewport. */
const VIEWPORT = { width: 1400, height: 800 };
const SLIDE = { width: 1152, height: 648 };
/** 3x keeps chart lines and small text crisp when the PDF is zoomed. */
const SCALE = 3;
const CLIP = {
  x: Math.round((VIEWPORT.width - SLIDE.width) / 2),
  y: Math.round((VIEWPORT.height - SLIDE.height) / 2),
  ...SLIDE,
};

export interface ReportPdf {
  pdf: Uint8Array;
  filename: string;
}

export async function renderReportPdf(shareToken: string): Promise<ReportPdf> {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ ...VIEWPORT, deviceScaleFactor: SCALE });
    await page.goto(`${appUrl()}/share/${encodeURIComponent(shareToken)}?pdf=true&slide=0`, { waitUntil: 'networkidle0', timeout: 90_000 });
    await page.waitForSelector('[data-slide-content="true"]', { timeout: 30_000 });
    await page.evaluate(waitForImages);

    const slideCount = await page.evaluate(layOutSlides);
    await page.evaluate(waitForCharts).catch((err: unknown) => logger.warn('chart wait failed', { error: String(err) }));
    await page.evaluate(pinCharts);
    // Charts redraw at their pinned sizes.
    await page.evaluate(waitForQuiet, 300, 3_000);

    const brand = await page
      .evaluate(() => document.querySelector('h1')?.textContent?.split(' AI Visibility')[0] || 'Report')
      .catch(() => 'Report');

    const doc = await PDFDocument.create();
    for (let slide = 0; slide < slideCount; slide++) {
      await page.evaluate(showSlide, slide);
      await page.evaluate(waitForQuiet, 100, 1_000);
      const image = await doc.embedPng(await page.screenshot({ type: 'png', clip: CLIP }));
      doc.addPage([SLIDE.width, SLIDE.height]).drawImage(image, { x: 0, y: 0, ...SLIDE });
    }
    if (doc.getPageCount() === 0) throw new Error('The report has no slides.');

    const slug = brand.replace(/[^a-z0-9]/gi, '-').toLowerCase().slice(0, 50);
    return { pdf: await doc.save(), filename: `Orchly-${slug}-AI-Visibility-Report.pdf` };
  } finally {
    await page.close().catch(() => {});
    await releaseBrowser(browser);
  }
}

// In-page steps. Each runs inside the browser, so it may use nothing from this module.

/**
 * Resolves once the page has gone `quietMs` without a DOM change, after at least two frames, or at
 * `maxMs`. Replaces fixed sleeps: a redraw that finishes in 80 ms costs 80 ms plus the quiet window.
 */
function waitForQuiet(quietMs: number, maxMs: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: number | undefined;
    let counting = false;
    const restart = () => {
      clearTimeout(timer);
      timer = window.setTimeout(done, quietMs);
    };
    const observer = new MutationObserver(() => {
      if (counting) restart();
    });
    const cap = window.setTimeout(() => done(), maxMs);
    function done() {
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(cap);
      resolve();
    }
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      counting = true;
      restart();
    }));
  });
}

function waitForImages(): Promise<unknown> {
  return Promise.all(
    Array.from(document.images).map((img) =>
      img.complete
        ? null
        : new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
            setTimeout(resolve, 3_000);
          }),
    ),
  );
}

/** Resolves once every Recharts SVG has a size and data marks in it, or after about ten seconds. */
function waitForCharts(): Promise<void> {
  return new Promise((resolve) => {
    if (!document.querySelector('[class*="recharts"], svg.recharts-surface')) return resolve();

    const pinContainers = () =>
      document.querySelectorAll<HTMLElement>('.recharts-responsive-container').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          el.style.width = `${r.width}px`;
          el.style.height = `${r.height}px`;
        }
      });
    // ResponsiveContainer measures on resize; nudge it until it has a size.
    pinContainers();
    for (let i = 0; i < 10; i++) setTimeout(() => window.dispatchEvent(new Event('resize')), i * 100);

    const isMark = (el: Element) => !/grid|axis|tick/.test(el.getAttribute('class') ?? '');
    const painted = (v: string | null) => !!v && v !== 'none' && v !== 'transparent';
    const chartReady = (svg: SVGSVGElement) => {
      const r = svg.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const paths = Array.from(svg.querySelectorAll('path')).filter(
        (p) => isMark(p) && (p.getAttribute('d')?.length ?? 0) > 20 && (painted(p.getAttribute('fill')) || painted(p.getAttribute('stroke'))),
      );
      const bars = Array.from(svg.querySelectorAll('rect')).filter(
        (b) => isMark(b) && Number(b.getAttribute('width')) > 5 && Number(b.getAttribute('height')) > 5 && painted(b.getAttribute('fill')),
      );
      return paths.length + bars.length > 0;
    };

    let attempts = 0;
    const check = () => {
      const svgs = Array.from(document.querySelectorAll<SVGSVGElement>('svg.recharts-surface'));
      const ready = svgs.length > 0 && svgs.every(chartReady);
      if (ready || attempts >= 50) {
        window.dispatchEvent(new Event('resize'));
        setTimeout(resolve, 1_000);
        return;
      }
      if (attempts % 5 === 0) window.dispatchEvent(new Event('resize'));
      attempts++;
      setTimeout(check, 200);
    };
    setTimeout(check, 500);
  });
}

/**
 * Lays every slide out at its PDF size: each fills the viewport with its content at exactly
 * 1152x648 in the middle, on a white page with the chat widgets, navigation and buttons around the
 * report gone. Returns the number of slides.
 */
function layOutSlides(): number {
  const slides = Array.from(document.querySelectorAll<HTMLElement>('[data-slide-container="true"]'));
  const contents = slides.map((slide) => slide.querySelector<HTMLElement>('[data-slide-content="true"]'));

  const hidden = [
    'header', 'button', '[class*="fixed"]', '[class*="z-50"]', '[class*="backdrop-blur"]', // design-lint-ignore selectors that hide UI in the PDF, not styles
    '[class*="chat"]', '[id*="chat"]', '[class*="widget"]', '[class*="hubspot"]', '[id*="hubspot"]', '[class*="hs-"]',
    '[class*="featurebase"]', '[id*="featurebase"]', '[class*="indicator"]', '[class*="navigation"]',
    '[class*="ScreenRecording"]', '[class*="screen-recording"]',
  ];
  // Page chrome only: slides keep their own buttons, fixed-layout tables and the like.
  const insideSlides = (el: Element) => slides.some((slide) => slide.contains(el) || el.contains(slide));
  for (const selector of hidden) {
    document.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      if (!insideSlides(el)) el.style.setProperty('display', 'none', 'important');
    });
  }
  document.querySelectorAll('iframe').forEach((frame) => {
    if (/hubspot|hs-scripts|featurebase|chat|widget/.test(`${frame.src} ${frame.id} ${frame.className}`)) frame.remove();
  });

  for (const el of [document.documentElement, document.body, document.querySelector<HTMLElement>('#__next, #root')]) {
    if (!el) continue;
    el.style.background = 'white';
    el.style.margin = '0';
    el.style.padding = '0';
  }

  const strip = slides[0]?.parentElement;
  if (strip) Object.assign(strip.style, { display: 'flex', transition: 'none', transform: 'none' });
  for (const slide of slides) {
    Object.assign(slide.style, {
      display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', flexShrink: '0',
      width: '100vw', height: '100vh', margin: '0', padding: '0', background: 'white',
    });
  }
  for (const content of contents) {
    if (!content) continue;
    Object.assign(content.style, {
      width: '1152px', minWidth: '1152px', maxWidth: '1152px',
      height: '648px', minHeight: '648px', maxHeight: '648px',
      padding: '64px', margin: '0 auto', boxSizing: 'border-box', overflow: 'visible', position: 'relative', background: 'white',
    });
    for (const child of Array.from(content.children) as HTMLElement[]) {
      if (child.classList.contains('h-full')) child.style.minHeight = '100%';
    }
  }
  window.dispatchEvent(new Event('resize'));
  return slides.length;
}

/** Pins every chart to the pixel size it was drawn at: ResponsiveContainer redraws on percentages. */
function pinCharts(): void {
  const pin = (el: HTMLElement | SVGElement | null) => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (el instanceof SVGElement) {
      el.setAttribute('width', `${r.width}`);
      el.setAttribute('height', `${r.height}`);
    } else {
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
    }
  };
  document.querySelectorAll<HTMLElement>('[data-slide-content="true"] > *').forEach((child) => {
    if (!child.querySelector('[class*="recharts"], svg.recharts-surface')) return;
    pin(child.querySelector<HTMLElement>('.flex-1, [class*="flex"]'));
    child.querySelectorAll<HTMLElement>('.recharts-responsive-container').forEach(pin);
    child.querySelectorAll<SVGElement>('svg.recharts-surface').forEach(pin);
  });
  window.dispatchEvent(new Event('resize'));
}

/** Shifts the strip so slide `index` fills the viewport. */
function showSlide(index: number): void {
  const strip = document.querySelector('[data-slide-container="true"]')?.parentElement;
  if (strip) strip.style.transform = `translateX(-${index * 100}vw)`;
}
