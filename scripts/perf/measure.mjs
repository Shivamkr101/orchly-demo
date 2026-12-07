// Orchly perf harness: drives real Chrome over CDP.
// - Cold load per route: TTFB/FCP/LCP/CLS, long tasks, every network request w/ timing + size + initiator
// - Soft nav: click sidebar links in one SPA session, measure click -> content settled + API calls fired
// Usage:
//   node measure.mjs cold <baseUrl> <route1,route2,...> [--auth] [--out name]
//   node measure.mjs soft <baseUrl> <startRoute> <route1,route2,...> [--auth] [--out name]
import puppeteer from 'puppeteer-core'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const [mode, baseUrl, ...rest] = process.argv.slice(2)
const flags = rest.filter(a => a.startsWith('--'))
const args = rest.filter(a => !a.startsWith('--'))
const useAuth = flags.includes('--auth')
const outName = (flags.find(f => f.startsWith('--out')) ? rest[rest.indexOf(flags.find(f => f.startsWith('--out'))) + 1] : null) || `${mode}-results`

const sessionPath = new URL('./session.json', import.meta.url).pathname
let session = null
if (useAuth) {
  if (!existsSync(sessionPath)) { console.error('no session.json — run auth-setup.mjs first'); process.exit(1) }
  session = JSON.parse(readFileSync(sessionPath, 'utf8'))
  if (session.expires_at * 1000 < Date.now() + 60_000) { console.error('session expired — re-run auth-setup.mjs'); process.exit(1) }
}

const VITALS_INIT = `(() => {
  window.__vitals = { lcp: null, fcp: null, cls: 0, longTasks: [], navStart: performance.timeOrigin }
  new PerformanceObserver(l => { for (const e of l.getEntries()) window.__vitals.lcp = { t: e.startTime, size: e.size, tag: e.element ? e.element.tagName + (e.element.className ? '.' + String(e.element.className).slice(0,60) : '') : null } })
    .observe({ type: 'largest-contentful-paint', buffered: true })
  new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__vitals.fcp = e.startTime })
    .observe({ type: 'paint', buffered: true })
  new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__vitals.cls += e.value })
    .observe({ type: 'layout-shift', buffered: true })
  new PerformanceObserver(l => { for (const e of l.getEntries()) window.__vitals.longTasks.push({ t: Math.round(e.startTime), d: Math.round(e.duration) }) })
    .observe({ type: 'longtask', buffered: true })
})()`

function trackNetwork(page) {
  const reqs = new Map()
  const order = []
  page.on('request', r => {
    const id = r._requestId || r.url() + Math.random()
    r.__id = id
    reqs.set(id, { url: r.url(), method: r.method(), type: r.resourceType(), start: Date.now(), initiator: null })
    order.push(id)
  })
  page.on('requestfinished', async r => {
    const rec = reqs.get(r.__id); if (!rec) return
    rec.end = Date.now()
    const res = r.response()
    rec.status = res?.status()
    try { rec.encodedBytes = (await res?.buffer())?.length ?? null } catch { rec.encodedBytes = null }
    const timing = res?.timing?.()
    if (timing) rec.ttfbMs = Math.round(timing.receiveHeadersEnd)
    rec.fromCache = res?.fromCache() || false
  })
  page.on('requestfailed', r => { const rec = reqs.get(r.__id); if (rec) { rec.end = Date.now(); rec.failed = r.failure()?.errorText } })
  return { reqs, order }
}

function summarizeRequests(reqs, t0, base) {
  const out = []
  for (const r of reqs.values()) {
    if (!r.end) r.end = Date.now()
    out.push({
      url: r.url.replace(base, '').slice(0, 160),
      type: r.type, method: r.method, status: r.status ?? null,
      startMs: r.start - t0, durMs: r.end - r.start,
      bytes: r.encodedBytes, cache: r.fromCache || undefined, failed: r.failed,
    })
  }
  out.sort((a, b) => a.startMs - b.startMs)
  return out
}

async function waitForQuiet(page, { quietMs = 1500, timeout = 35000, inflight }) {
  const start = Date.now()
  let lastActive = Date.now()
  while (Date.now() - start < timeout) {
    if (inflight() > 0) lastActive = Date.now()
    else if (Date.now() - lastActive >= quietMs) return Date.now() - quietMs - start
    await new Promise(r => setTimeout(r, 100))
  }
  return Date.now() - start // timed out
}

async function launch() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 },
  })
  return browser
}

async function setAuth(browser, base) {
  if (!session) return
  const url = new URL(base)
  const cookies = session.cookies.map(c => ({
    name: c.name, value: c.value, domain: url.hostname, path: '/',
    httpOnly: false, secure: url.protocol === 'https:', sameSite: 'Lax',
  }))
  await browser.setCookie(...cookies)
}

const results = { mode, baseUrl, auth: useAuth, startedAt: new Date().toISOString(), routes: [] }

if (mode === 'cold') {
  const routes = args[0].split(',')
  const browser = await launch()
  await setAuth(browser, baseUrl)
  for (const route of routes) {
    for (const pass of ['cold', 'warm']) {
      const page = await browser.newPage()
      const cdp = await page.createCDPSession()
      if (pass === 'cold') { await cdp.send('Network.clearBrowserCache') }
      await page.evaluateOnNewDocument(VITALS_INIT)
      const net = trackNetwork(page)
      let inflightCount = 0
      page.on('request', () => inflightCount++)
      page.on('requestfinished', () => inflightCount--)
      page.on('requestfailed', () => inflightCount--)
      const t0 = Date.now()
      let navErr = null
      try {
        await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded', timeout: 45000 })
      } catch (e) { navErr = e.message }
      const quietAt = await waitForQuiet(page, { inflight: () => inflightCount })
      const vitals = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0]
        return { ...window.__vitals, ttfb: nav ? Math.round(nav.responseStart) : null,
          domContentLoaded: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
          loadEvent: nav ? Math.round(nav.loadEventEnd) : null,
          finalUrl: location.pathname }
      }).catch(() => null)
      const requests = summarizeRequests(net.reqs, t0, baseUrl)
      const jsBytes = requests.filter(r => r.type === 'script').reduce((s, r) => s + (r.bytes || 0), 0)
      const apiCalls = requests.filter(r => r.type === 'fetch' || r.type === 'xhr')
      results.routes.push({
        route, pass, navErr,
        quietAtMs: quietAt,
        ttfb: vitals?.ttfb, fcp: vitals?.fcp ? Math.round(vitals.fcp) : null,
        lcp: vitals?.lcp ? { ...vitals.lcp, t: Math.round(vitals.lcp.t) } : null,
        cls: vitals ? +vitals.cls.toFixed(4) : null,
        longTaskMs: vitals ? vitals.longTasks.reduce((s, t) => s + t.d, 0) : null,
        longTasks: vitals?.longTasks?.length,
        finalUrl: vitals?.finalUrl,
        totalRequests: requests.length,
        jsKB: Math.round(jsBytes / 1024),
        totalKB: Math.round(requests.reduce((s, r) => s + (r.bytes || 0), 0) / 1024),
        apiCallCount: apiCalls.length,
        requests,
      })
      console.log(`[cold] ${route} (${pass}): ttfb=${vitals?.ttfb}ms fcp=${vitals?.fcp|0}ms lcp=${vitals?.lcp ? Math.round(vitals.lcp.t) : '-'}ms quiet=${quietAt}ms js=${Math.round(jsBytes/1024)}KB reqs=${requests.length} api=${apiCalls.length} longtask=${vitals ? vitals.longTasks.reduce((s,t)=>s+t.d,0) : '-'}ms${navErr ? ' NAVERR ' + navErr : ''}`)
      await page.close()
    }
  }
  await browser.close()
}

if (mode === 'soft') {
  const startRoute = args[0]
  const routes = args[1].split(',')
  const browser = await launch()
  await setAuth(browser, baseUrl)
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(VITALS_INIT)
  const net = trackNetwork(page)
  let inflightCount = 0
  page.on('request', () => inflightCount++)
  page.on('requestfinished', () => inflightCount--)
  page.on('requestfailed', () => inflightCount--)
  await page.goto(baseUrl + startRoute, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await waitForQuiet(page, { inflight: () => inflightCount })
  for (const route of routes) {
    // find the sidebar link for this route
    const clicked = await page.evaluate(href => {
      const a = Array.from(document.querySelectorAll('a[href]')).find(a => a.getAttribute('href') === href)
      if (!a) return false
      a.click()
      return true
    }, route)
    const t0 = Date.now()
    net.reqs.clear()
    if (!clicked) {
      // fall back to router push via history (still soft nav)
      await page.evaluate(href => { window.next?.router?.push?.(href) ?? history.pushState({}, '', href) }, route)
    }
    // wait for URL change
    try { await page.waitForFunction(r => location.pathname.endsWith(r) || location.pathname.includes(r), { timeout: 15000 }, route.split('/').pop()) } catch {}
    const urlChangedAt = Date.now() - t0
    const quietAt = await waitForQuiet(page, { inflight: () => inflightCount })
    const requests = summarizeRequests(net.reqs, t0, baseUrl)
    const apiCalls = requests.filter(r => r.type === 'fetch' || r.type === 'xhr')
    const longTasks = await page.evaluate(t => window.__vitals.longTasks.filter(x => x.t + performance.timeOrigin > t), t0 - 5)
    results.routes.push({
      route, clicked, urlChangedAtMs: urlChangedAt, quietAtMs: quietAt,
      apiCallCount: apiCalls.length,
      jsKB: Math.round(requests.filter(r => r.type === 'script').reduce((s, r) => s + (r.bytes || 0), 0) / 1024),
      requests,
    })
    console.log(`[soft] ${route}: urlChange=${urlChangedAt}ms quiet=${quietAt}ms api=${apiCalls.length} newJs=${Math.round(requests.filter(r=>r.type==='script').reduce((s,r)=>s+(r.bytes||0),0)/1024)}KB clicked=${clicked}`)
  }
  await browser.close()
}

const outPath = new URL(`./${outName}.json`, import.meta.url).pathname
writeFileSync(outPath, JSON.stringify(results, null, 2))
console.log('wrote', outPath)
