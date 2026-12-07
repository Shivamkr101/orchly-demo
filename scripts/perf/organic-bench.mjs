// Organic Traffic benchmark: every interaction a person makes on the page, timed to "no skeleton left".
// Usage: node organic-bench.mjs <baseUrl> <workspaceSlug> <runs> <outName>
// Needs session.json from auth-setup.mjs.
import puppeteer from 'puppeteer-core'
import { readFileSync, writeFileSync } from 'node:fs'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const [baseUrl, slug, runsArg, outName = 'organic-bench'] = process.argv.slice(2)
const runs = Number(runsArg || 3)
const session = JSON.parse(readFileSync(new URL('./session.json', import.meta.url), 'utf8'))
if (session.expires_at * 1000 < Date.now() + 60_000) { console.error('session expired, re-run auth-setup.mjs'); process.exit(1) }

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-first-run', '--disable-background-timer-throttling', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
})
const host = new URL(baseUrl).hostname
await browser.setCookie(...session.cookies.map(c => ({ name: c.name, value: c.value, domain: host, path: '/', secure: false, sameSite: 'Lax' })))
let page
const t0 = { t: Date.now() }
const reqs = []
// A new tab each run: nothing in memory or sessionStorage, like opening the app fresh.
async function newTab() {
  if (page) await page.close()
  page = await browser.newPage()
  page.on('request', r => { r.__rec = { url: r.url(), start: Date.now() - t0.t }; reqs.push(r.__rec) })
  const fin = r => { if (r.__rec) r.__rec.end = Date.now() - t0.t }
  page.on('requestfinished', fin); page.on('requestfailed', fin)
}
const isData = u => u.includes('/api/') || u.includes('supabase.co/rest')
const short = u => u.replace(baseUrl, '').replace(/https:\/\/[a-z0-9]+\.supabase\.co/, 'SB').slice(0, 120)

// Ready: the main pane has content (`needle` text visible) and no skeleton / full-page loader left in it.
async function waitReady(needle, timeout = 45000) {
  // Two frames, so a click has rendered its loading state before we look for its absence.
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {})
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const ok = await page.evaluate((needle) => {
      const main = document.querySelector('main') || document.body
      const needles = Array.isArray(needle) ? needle : needle ? [needle] : []
      if (needles.length && !needles.some(n => (main.innerText || '').includes(n))) return false
      return main.querySelectorAll('.animate-pulse').length === 0
    }, needle).catch(() => false)
    if (ok) return Date.now() - t0.t
    await new Promise(r => setTimeout(r, 20))
  }
  return null
}

async function step(name, action, needle) {
  reqs.length = 0
  t0.t = Date.now()
  await action()
  const readyAt = await waitReady(needle)
  await new Promise(r => setTimeout(r, 1200)) // let stragglers land so they are counted
  const data = reqs.filter(x => isData(x.url))
  return { name, readyAt, dataCalls: data.length, data: data.map(x => ({ u: short(x.url), s: x.start, e: x.end })) }
}

const clickText = (sel, text) => page.evaluate((sel, text) => {
  const el = Array.from(document.querySelectorAll(sel)).find(e => (e.textContent || '').trim() === text)
  if (el) el.click()
  return !!el
}, sel, text)
const clickHref = href => page.evaluate(h => {
  const a = Array.from(document.querySelectorAll('a[href]')).find(a => a.getAttribute('href') === h)
  if (a) a.click()
  return !!a
}, href)
// A pointer rests on a control before clicking it; 150ms is on the quick end of that.
async function hoverThenClick(text) {
  const handle = await page.evaluateHandle(text => Array.from(document.querySelectorAll('main button')).find(e => (e.textContent || '').trim() === text), text)
  const el = handle.asElement()
  if (el) { await el.hover(); await new Promise(r => setTimeout(r, 150)) }
  return el
}
async function pickPlatform(label) {
  // The trigger occasionally swallows a click mid-render. Retry only while the list is still shut:
  // clicking an open dropdown closes it again.
  const isOpen = () => page.evaluate(() => !!document.querySelector('[role="option"]'))
  for (let attempt = 0; attempt < 3 && !(await isOpen()); attempt++) {
    await page.click('main button[role="combobox"]').catch(() => {})
    try { await page.waitForSelector('[role="option"]', { timeout: 3000 }) } catch { await new Promise(r => setTimeout(r, 400)) }
  }
  if (!(await isOpen())) throw new Error('platform dropdown did not open')
  // Hover the option before clicking, as a pointer does on the way to it.
  const opt = await page.evaluateHandle(label => Array.from(document.querySelectorAll('[role="option"]')).find(e => (e.textContent || '').trim() === label), label)
  const el = opt.asElement()
  if (!el) throw new Error(`platform option not found: ${label}`)
  await el.hover()
  await new Promise(r => setTimeout(r, 150))
  await el.click() // real pointer events: the listbox ignores a scripted DOM click after a hover
}

const results = []
for (let i = 0; i < runs; i++) {
  await newTab()
  const steps = []
  steps.push(await step('new tab load', () => { page.goto(`${baseUrl}/${slug}/organic/dashboard`, { timeout: 60000 }).catch(() => {}) }, 'Keywords'))
  steps.push(await step('reload', () => { page.reload({ timeout: 60000 }).catch(() => {}) }, 'Keywords'))
  steps.push(await step('tab Pages', () => clickText('main button', 'Pages'), 'Pages'))
  steps.push(await step('tab Countries', () => clickText('main button', 'Countries'), 'Countries'))
  steps.push(await step('tab Devices', () => clickText('main button', 'Devices'), 'Devices'))
  steps.push(await step('tab Keywords again', () => clickText('main button', 'Keywords'), 'Keywords'))
  steps.push(await step('platform GA4 (not connected)', () => pickPlatform('Analytics (GA4)'), ['Sources', 'Connect Google Analytics']))
  steps.push(await step('platform Both', () => pickPlatform('Search Console + Analytics'), 'Events'))
  steps.push(await step('platform Bing', () => pickPlatform('Bing'), 'Keywords'))
  steps.push(await step('platform GSC again', () => pickPlatform('Search Console'), 'Countries'))
  await hoverThenClick('Indexing')
  steps.push(await step('sub-tab Indexing', () => clickText('main button', 'Indexing'), 'Last Inspection'))
  await hoverThenClick('Settings')
  steps.push(await step('sub-tab Settings', () => clickText('main button', 'Settings'), 'Branded Keywords'))
  await hoverThenClick('Dashboard')
  steps.push(await step('sub-tab Dashboard again', () => clickText('main button', 'Dashboard'), 'Countries'))
  // In-app arrival: Home, then the sidebar link.
  await clickHref(`/${slug}`)
  await page.waitForFunction(p => location.pathname === p, { timeout: 15000 }, `/${slug}`).catch(() => {})
  await new Promise(r => setTimeout(r, 2000))
  steps.push(await step('sidebar Home -> Organic', () => clickHref(`/${slug}/organic/dashboard`), 'Keywords'))
  for (const s of steps) console.log(`run${i} ${s.name.padEnd(26)} ready=${String(s.readyAt).padStart(5)}ms data=${s.dataCalls}`)
  results.push(steps)
}
await browser.close()

const names = results[0].map(s => s.name)
const summary = {}
for (const n of names) {
  const v = results.map(r => r.find(s => s.name === n)).filter(Boolean)
  const med = a => { a = a.filter(x => x != null).sort((x, y) => x - y); return a[Math.floor(a.length / 2)] ?? null }
  summary[n] = { ready: med(v.map(s => s.readyAt)), dataCalls: med(v.map(s => s.dataCalls)), firstRunReady: v[0].readyAt }
}
console.log('MEDIAN')
for (const [n, s] of Object.entries(summary)) console.log(`  ${n.padEnd(26)} ready=${String(s.ready).padStart(5)}ms (first run ${s.firstRunReady}) data=${s.dataCalls}`)
writeFileSync(new URL(`./${outName}.json`, import.meta.url), JSON.stringify({ baseUrl, at: new Date().toISOString(), summary, results }, null, 2))
