#!/usr/bin/env node
/**
 * Download platform favicons into public/provider-logos, so the app serves its own copies instead of
 * hot-linking a favicon service at runtime (slow, and a third party would see every page view).
 *
 *   node scripts/fetch-platform-logos.mjs            # fetch the ones not in the repo yet
 *   node scripts/fetch-platform-logos.mjs --force    # re-fetch all of them
 *
 * Then point the platform's `logo` in src/lib/platforms.ts at /provider-logos/<key>.png. Add a new
 * platform by adding its key and site domain below.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const DOMAINS = {
  phind: 'phind.com',
  kagi: 'kagi.com',
  apple: 'apple.com',
  duckduckgo: 'duckduckgo.com',
  commoncrawl: 'commoncrawl.org',
  mistral: 'mistral.ai',
  cohere: 'cohere.com',
  together: 'together.ai',
  webzio: 'webz.io',
  ai21: 'ai21.com',
  huggingchat: 'huggingface.co',
  character: 'character.ai',
  jasper: 'jasper.ai',
  copyai: 'copy.ai',
  writesonic: 'writesonic.com',
  baidu: 'baidu.com',
  huawei: 'huawei.com',
  yahoo: 'yahoo.com',
}

// Google's favicon service returns the site's largest icon up to `sz`, as PNG.
const SIZE = 128
// Below this the service fell back to its generic globe, or the site only ships a tiny icon.
const MIN_BYTES = 400

const OUT = path.join(process.cwd(), 'public', 'provider-logos')
const force = process.argv.includes('--force')
mkdirSync(OUT, { recursive: true })

let failed = 0
for (const [key, domain] of Object.entries(DOMAINS)) {
  const file = path.join(OUT, `${key}.png`)
  if (existsSync(file) && !force) {
    console.log(`skip  ${key} (already in the repo)`)
    continue
  }
  try {
    const res = await fetch(`https://www.google.com/s2/favicons?domain=${domain}&sz=${SIZE}`)
    const body = Buffer.from(await res.arrayBuffer())
    if (!res.ok || body.length < MIN_BYTES) throw new Error(`HTTP ${res.status}, ${body.length} bytes`)
    writeFileSync(file, body)
    console.log(`saved ${key} <- ${domain} (${body.length} bytes)`)
  } catch (err) {
    failed++
    console.error(`FAIL  ${key} <- ${domain}: ${err.message}`)
  }
}
process.exit(failed ? 1 : 0)
