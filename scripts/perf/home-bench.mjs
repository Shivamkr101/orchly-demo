// Home page benchmark: time to greeting, time until every card holds data, and every request made.
// Usage: node home-bench.mjs <baseUrl> <workspaceSlug> <runs> <outName>
// Needs session.json from auth-setup.mjs.
import puppeteer from 'puppeteer-core'
import { readFileSync, writeFileSync } from 'node:fs'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const [baseUrl, slug, runsArg, outName = 'home-bench'] = process.argv.slice(2)
const runs = Number(runsArg || 5)
const session = JSON.parse(readFileSync(new URL('./session.json', import.meta.url), 'utf8'))
if (session.expires_at * 1000 < Date.now() + 60_000) { console.error('session expired, re-run auth-setup.mjs'); process.exit(1) }

// Ready = greeting painted and no pulsing placeholder left inside the home container.
const READY = `(() => {
  const h1 = Array.from(document.querySelectorAll('h1')).find(h => /^Good (morning|afternoon|evening)/.test(h.textContent || ''))
  if (!h1) return { greet: false, ready: false }
  const root = h1.closest('.flex-1') || document.body
  return { greet: true, ready: root.querySelectorAll('.animate-pulse').length === 0 }
})()`

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-first-run', '--disable-background-timer-throttling', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
})
const host = new URL(baseUrl).hostname
await browser.setCookie(...session.cookies.map(c => ({ name: c.name, value: c.value, domain: host, path: '/', secure: false, sameSite: 'Lax' })))

function track(page, t0ref) {
  const list = []
  page.on('request', r => { r.__rec = { url: r.url(), type: r.resourceType(), start: Date.now() - t0ref.t }; list.push(r.__rec) })
  const fin = r => { if (r.__rec) r.__rec.end = Date.now() - t0ref.t }
  page.on('requestfinished', fin); page.on('requestfailed', fin)
  return list
}

const isData = u => u.includes('/api/') || u.includes('supabase.co/rest') || u.includes('supabase.co/auth')
const short = u => u.replace(baseUrl, '').replace(/https:\/\/[a-z0-9]+\.supabase\.co/, 'SB').replace(/workspace_id=eq\.[0-9a-f-]+/g, 'ws').slice(0, 110)

async function waitReady(page, t0) {
  let greetAt = null
  const deadline = Date.now() + 40000
  while (Date.now() < deadline) {
    const s = await page.evaluate(READY).catch(() => ({}))
    if (s.greet && greetAt == null) greetAt = Date.now() - t0
    if (s.ready) return { greetAt, readyAt: Date.now() - t0 }
    await new Promise(r => setTimeout(r, 25))
  }
  return { greetAt, readyAt: null }
}

const results = []
const page = await browser.newPage()
const cdp = await page.createCDPSession()
const t0ref = { t: Date.now() }
const reqs = track(page, t0ref)

for (let i = 0; i < runs; i++) {
  // Full load (browser cache cleared on run 0 only; later runs are a returning visitor).
  await page.goto('about:blank')
  if (i === 0) await cdp.send('Network.clearBrowserCache')
  reqs.length = 0
  t0ref.t = Date.now()
  page.goto(`${baseUrl}/${slug}`, { waitUntil: 'load', timeout: 60000 }).catch(() => {})
  const r = await waitReady(page, t0ref.t)
  await new Promise(r => setTimeout(r, 1500))
  const fcp = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null)
  const data = reqs.filter(x => isData(x.url))
  results.push({ kind: 'load', run: i, fcp: fcp && Math.round(fcp), ...r, requests: reqs.length, dataCalls: data.length,
    data: data.map(x => ({ u: short(x.url), s: x.start, e: x.end })) })
  console.log(`load#${i} fcp=${fcp|0} greet=${r.greetAt} ready=${r.readyAt} reqs=${reqs.length} data=${data.length}`)

  // Soft nav: go to Documents, then click the sidebar Home link back.
  await page.goto(`${baseUrl}/${slug}/documents`, { waitUntil: 'networkidle2' }).catch(() => {})
  reqs.length = 0
  const clicked = await page.evaluate(href => {
    const a = Array.from(document.querySelectorAll('a[href]')).find(a => a.getAttribute('href') === href)
    if (a) a.click()
    return !!a
  }, `/${slug}`)
  t0ref.t = Date.now()
  if (!clicked) page.goto(`${baseUrl}/${slug}`, { waitUntil: 'load', timeout: 60000 }).catch(() => {})
  const s = await waitReady(page, t0ref.t)
  await new Promise(r => setTimeout(r, 1500))
  const sdata = reqs.filter(x => isData(x.url))
  results.push({ kind: 'soft', run: i, clicked, ...s, dataCalls: sdata.length, data: sdata.map(x => ({ u: short(x.url), s: x.start, e: x.end })) })
  console.log(`soft#${i} clicked=${clicked} greet=${s.greetAt} ready=${s.readyAt} data=${sdata.length}`)

  // Return visit inside the app: Home -> Documents -> Home, all client-side navigations.
  const clickHref = href => page.evaluate(h => {
    const a = Array.from(document.querySelectorAll('a[href]')).find(a => a.getAttribute('href') === h)
    if (a) a.click()
    return !!a
  }, href)
  await clickHref(`/${slug}/documents`)
  await page.waitForFunction(p => location.pathname === p, { timeout: 15000 }, `/${slug}/documents`).catch(() => {})
  await new Promise(r => setTimeout(r, 1500))
  reqs.length = 0
  t0ref.t = Date.now()
  const back = await clickHref(`/${slug}`)
  await page.waitForFunction(p => location.pathname === p, { timeout: 15000 }, `/${slug}`).catch(() => {})
  const rt = await waitReady(page, t0ref.t)
  await new Promise(r => setTimeout(r, 1500))
  const rdata = reqs.filter(x => isData(x.url))
  results.push({ kind: 'return', run: i, clicked: back, ...rt, dataCalls: rdata.length, data: rdata.map(x => ({ u: short(x.url), s: x.start, e: x.end })) })
  console.log(`return#${i} clicked=${back} greet=${rt.greetAt} ready=${rt.readyAt} data=${rdata.length}`)
}

await browser.close()
const med = (k, f) => { const v = results.filter(r => r.kind === k).map(f).filter(x => x != null).sort((a, b) => a - b); return v[Math.floor(v.length / 2)] }
const summary = {
  load: { fcp: med('load', r => r.fcp), greet: med('load', r => r.greetAt), ready: med('load', r => r.readyAt), dataCalls: med('load', r => r.dataCalls), requests: med('load', r => r.requests) },
  soft: { greet: med('soft', r => r.greetAt), ready: med('soft', r => r.readyAt), dataCalls: med('soft', r => r.dataCalls) },
  return: { greet: med('return', r => r.greetAt), ready: med('return', r => r.readyAt), dataCalls: med('return', r => r.dataCalls) },
}
console.log('MEDIAN', JSON.stringify(summary))
writeFileSync(new URL(`./${outName}.json`, import.meta.url), JSON.stringify({ baseUrl, at: new Date().toISOString(), summary, results }, null, 2))
