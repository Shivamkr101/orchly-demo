/**
 * CSV import for prompts: the template, a small parser (quotes, commas, semicolons or tabs, CRLF, a
 * BOM) and the checks that turn a file into draft rows. A row error skips the row (no prompt, too
 * short, duplicate, already tracked); a warning keeps it with something fixed or dropped (unknown
 * country, model or label); a file error (no prompt column, too many rows) stops the import.
 */

import { ALL_PLATFORMS } from '@/lib/entitlements/platforms'
import { platformName } from '@/lib/platforms'
import { UNIQUE_COUNTRIES } from '@/lib/constants/countries'
import type { Branding, Intent } from '@/lib/prompt-discovery/types'
import { draftKey, type DraftRow, type DraftState, type DraftTopic, type ExistingTopic } from './drafts'

const CSV_COLUMNS = ['prompt', 'topic', 'country', 'intent', 'branding', 'tags', 'models'] as const
type Column = (typeof CSV_COLUMNS)[number]

export const MAX_CSV_ROWS = 1000
export const MAX_CSV_BYTES = 2 * 1024 * 1024
export const PROMPT_MIN = 5
export const PROMPT_MAX = 500
export const TAG_MAX = 60
const MAX_TAGS = 10

// Every accepted format shows up once: codes and names, label spellings, both list separators.
const TEMPLATE_ROWS = [
  ['What is the best CRM for a small sales team?', 'CRM software', 'US', 'commercial', 'non-branded', 'Sales lead;SMB', 'ChatGPT;Perplexity'],
  ['How does Acme CRM pricing compare to HubSpot?', 'Pricing', 'United Kingdom', 'Commercial', 'branded', 'Pricing|Comparison', 'chatgpt;google-ai-overview'],
  ['How do I import contacts into a CRM?', 'CRM software', 'DE', 'informational', '', '', ''],
  ['Sign up for a free CRM trial', 'CRM software', '', 'transactional', 'Non Branded', '', 'Google AI Overview'],
]

const quote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export function templateCsv() {
  return [CSV_COLUMNS.join(','), ...TEMPLATE_ROWS.map((r) => r.map(quote).join(','))].join('\r\n') + '\r\n'
}

/** A row of fields, with the file line it started on. */
export type CsvRow = string[] & { line?: number }

/** Parses CSV text into rows of fields. Blank lines are dropped; each row keeps its starting line. */
export function parseCsv(text: string): CsvRow[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  // Excel in many locales writes semicolons; a tab means it was pasted from a sheet.
  const firstLine = src.slice(0, src.search(/\r?\n|$/))
  const delim = firstLine.includes(',') ? ',' : firstLine.includes(';') ? ';' : firstLine.includes('\t') ? '\t' : ','

  const rows: CsvRow[] = []
  let row: CsvRow = []
  let field = ''
  let quoted = false
  let line = 1
  let start = 1
  const end = () => { row.line = start; rows.push(row); row = []; field = ''; start = line }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else {
        // A quoted field can hold a line break; it still counts as a line of the file.
        if (c === '\n' || (c === '\r' && src[i + 1] !== '\n')) line++
        field += c
      }
    } else if (c === '"' && field === '') {
      quoted = true
    } else if (c === delim) {
      row.push(field); field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      line++
      row.push(field); end()
    } else {
      field += c
    }
  }
  if (field !== '' || row.length) { row.push(field); end() }
  return rows.filter((r) => r.some((f) => f.trim() !== ''))
}

export interface CsvIssue {
  /** 1-based line in the file. */
  line: number
  /** error: the row is skipped (or, on line 1 of a fatal result, the file). warning: kept with a fix. */
  level: 'error' | 'warning'
  message: string
}

/** Header names, and the spellings people use for them, compared with case, spaces and dashes ignored. */
const HEADER_ALIASES: Record<string, Column> = {
  prompt: 'prompt', prompts: 'prompt', prompttext: 'prompt', text: 'prompt', question: 'prompt', query: 'prompt',
  topic: 'topic', topics: 'topic', topicname: 'topic',
  country: 'country', market: 'country', location: 'country', countrycode: 'country',
  intent: 'intent', buyerintent: 'intent',
  branding: 'branding', branded: 'branding', brand: 'branding',
  tags: 'tags', tag: 'tags', labels: 'tags',
  models: 'models', model: 'models', platforms: 'models', platform: 'models', engines: 'models',
}

/** Lower case, letters and digits only: "Non Branded", "non-branded" and "non_branded" all match. */
const flat = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')

const INTENT_VALUES: Record<string, Intent> = {
  informational: 'informational', info: 'informational', information: 'informational', research: 'informational', learn: 'informational',
  commercial: 'commercial', comparison: 'commercial', compare: 'commercial', consideration: 'commercial', investigation: 'commercial',
  transactional: 'transactional', transaction: 'transactional', purchase: 'transactional', buy: 'transactional', decision: 'transactional',
}
const BRANDING_VALUES: Record<string, Branding> = {
  branded: 'branded', brand: 'branded', yes: 'branded', true: 'branded', y: 'branded',
  nonbranded: 'non_branded', unbranded: 'non_branded', notbranded: 'non_branded', generic: 'non_branded',
  nonbrand: 'non_branded', no: 'non_branded', false: 'non_branded', n: 'non_branded',
}

const MODEL_VALUES: Record<string, string> = {
  ...Object.fromEntries(ALL_PLATFORMS.flatMap((p) => [[flat(p), p], [flat(platformName(p)), p]])),
  openai: 'chatgpt', gpt: 'chatgpt',
  aioverview: 'google-ai-overview', aioverviews: 'google-ai-overview', googleaioverviews: 'google-ai-overview', sge: 'google-ai-overview',
  aimode: 'google-ai-mode', googleai: 'google-ai-mode',
  anthropic: 'claude', googlegemini: 'gemini', bard: 'gemini',
}

const COUNTRY_VALUES: Record<string, string> = Object.fromEntries(
  UNIQUE_COUNTRIES.flatMap((c) => [[c.code.toLowerCase(), c.code], [flat(c.name), c.code]]),
)
// Common spellings that are neither the ISO code nor the name we store.
Object.assign(COUNTRY_VALUES, {
  uk: 'GB', greatbritain: 'GB', england: 'GB', britain: 'GB',
  usa: 'US', us: 'US', unitedstatesofamerica: 'US', america: 'US',
  uae: 'AE', southkorea: 'KR', korea: 'KR',
})

const countryCode = (raw: string) => COUNTRY_VALUES[raw.trim().toLowerCase()] ?? COUNTRY_VALUES[flat(raw)]

const splitList = (v: string, seps: RegExp) =>
  [...new Set(v.split(seps).map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean))]

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export interface CsvImport {
  drafts: DraftState
  issues: CsvIssue[]
  /** Data rows read, before any were skipped. */
  total: number
  /** Rows left out (one error each). */
  skipped: number
}

/** A prompt the workspace already tracks, for the "already tracked" check. */
export interface TrackedPrompt { text: string; topicId?: string | null; country?: string | null }

/**
 * Turns parsed CSV into drafts. Returns a list of file-level errors instead when the file cannot be
 * used at all (empty, no prompt or topic column, too many rows).
 */
export function importCsv(rows: CsvRow[], opts: {
  existing: ExistingTopic[]
  defaultCountry: string
  allowedModels: string[]
  /** Prompts already in the workspace. */
  tracked?: TrackedPrompt[]
}): CsvIssue[] | CsvImport {
  if (!rows.length) return [{ line: 1, level: 'error', message: 'The file is empty.' }]

  // The first row must name the columns, in any order.
  const cols = rows[0].map((h) => HEADER_ALIASES[flat(h)])
  const missing = (['prompt', 'topic'] as const).filter((c) => !cols.includes(c))
  if (missing.length) {
    const names = missing.map((m) => `"${m}"`).join(' and ')
    return [{
      line: 1,
      level: 'error',
      message: `No ${names} column. The first row must name the columns, for example: ${CSV_COLUMNS.join(', ')}.`,
    }]
  }
  const body = rows.slice(1)
  if (!body.length) return [{ line: 2, level: 'error', message: 'There are no rows under the column names.' }]
  if (body.length > MAX_CSV_ROWS) {
    return [{ line: 1, level: 'error', message: `Up to ${MAX_CSV_ROWS.toLocaleString()} rows per file. This one has ${body.length.toLocaleString()}. Split it and import each part.` }]
  }

  const issues: CsvIssue[] = []
  const ignored = rows[0].filter((h, i) => h.trim() && !cols[i]).map((h) => `"${h.trim()}"`)
  if (ignored.length) {
    issues.push({ line: 1, level: 'warning', message: `Ignored ${ignored.length === 1 ? 'a column we do not use' : 'columns we do not use'}: ${ignored.join(', ')}.` })
  }
  const dupeCols = CSV_COLUMNS.filter((c) => cols.filter((x) => x === c).length > 1)
  if (dupeCols.length) {
    issues.push({ line: 1, level: 'warning', message: `More than one ${dupeCols.map((c) => `"${c}"`).join(', ')} column. Using the first.` })
  }

  const topics: DraftTopic[] = []
  const out: DraftRow[] = []
  const seen = new Map<string, number>()
  const tracked = new Set((opts.tracked ?? []).map((t) => `${norm(t.text)}|${t.topicId ?? ''}|${(t.country || opts.defaultCountry).toUpperCase()}`))
  let skipped = 0

  const topicFor = (name: string): DraftTopic => {
    const n = name.trim().replace(/\s+/g, ' ').slice(0, 80)
    const found = topics.find((t) => norm(t.name) === norm(n))
    if (found) return found
    const known = opts.existing.find((t) => norm(t.name) === norm(n))
    const t: DraftTopic = known ? { key: `id:${known.id}`, id: known.id, name: known.name } : { key: draftKey('t'), name: n }
    topics.push(t)
    return t
  }

  body.forEach((fields, i) => {
    const line = fields.line ?? i + 2
    const get = (c: Column) => {
      const idx = cols.indexOf(c)
      return idx >= 0 ? (fields[idx] ?? '').trim() : ''
    }
    const skip = (message: string) => { issues.push({ line, level: 'error', message }); skipped++ }
    const warn = (message: string) => issues.push({ line, level: 'warning', message })

    const text = get('prompt').replace(/\s+/g, ' ')
    const topicName = get('topic')
    if (!text && !topicName) return skip('No prompt and no topic. Skipped.')
    if (!text) return skip('No prompt. Skipped.')
    if (!topicName) return skip('No topic. Skipped.')
    if (text.length < PROMPT_MIN) return skip(`Prompt is shorter than ${PROMPT_MIN} characters. Skipped.`)
    if (text.length > PROMPT_MAX) return skip(`Prompt is ${text.length.toLocaleString()} characters; the most is ${PROMPT_MAX}. Skipped.`)

    const rawCountry = get('country')
    let country = opts.defaultCountry
    if (rawCountry) {
      const code = countryCode(rawCountry)
      if (code) country = code
      else warn(`Country "${rawCountry}" is not a country code or name we know. Using ${opts.defaultCountry}.`)
    }

    const topic = topicFor(topicName)
    const sig = `${norm(text)}|${topic.id ?? topic.key}|${country}`
    const first = seen.get(sig)
    if (first) return skip(`Same prompt, topic and country as line ${first}. Skipped.`)
    seen.set(sig, line)
    if (topic.id && tracked.has(`${norm(text)}|${topic.id}|${country}`)) return skip('Already tracked in this topic and country. Skipped.')

    const rawIntent = get('intent')
    const intent = rawIntent ? INTENT_VALUES[flat(rawIntent)] ?? null : null
    if (rawIntent && !intent) warn(`Intent "${rawIntent}" is not informational, commercial or transactional. Set automatically instead.`)

    const rawBranding = get('branding')
    const branding = rawBranding ? BRANDING_VALUES[flat(rawBranding)] ?? null : null
    if (rawBranding && !branding) warn(`Branding "${rawBranding}" is not branded or non-branded. Set automatically instead.`)

    let tags = splitList(get('tags'), /[;|]/)
    const long = tags.filter((t) => t.length > TAG_MAX)
    if (long.length) warn(`${long.length === 1 ? 'A tag is' : `${long.length} tags are`} longer than ${TAG_MAX} characters. Shortened.`)
    tags = [...new Set(tags.map((t) => t.slice(0, TAG_MAX).trim()))]
    if (tags.length > MAX_TAGS) {
      warn(`Up to ${MAX_TAGS} tags per prompt. Kept the first ${MAX_TAGS}.`)
      tags = tags.slice(0, MAX_TAGS)
    }

    let models = [...opts.allowedModels]
    const rawModels = get('models')
    if (rawModels) {
      const picked: string[] = []
      const unknown: string[] = []
      const locked: string[] = []
      for (const m of splitList(rawModels, /[;|,]/)) {
        const id = MODEL_VALUES[flat(m)]
        if (!id) unknown.push(`"${m}"`)
        else if (!opts.allowedModels.includes(id)) locked.push(platformName(id))
        else if (!picked.includes(id)) picked.push(id)
      }
      if (unknown.length) warn(`Unknown ${unknown.length === 1 ? 'model' : 'models'} ${unknown.join(', ')} dropped.`)
      if (locked.length) warn(`${locked.join(', ')} ${locked.length === 1 ? 'is' : 'are'} not in your plan. Dropped.`)
      if (picked.length) models = picked
      else warn('No usable models left, so every model in your plan is used.')
    }

    out.push({
      key: draftKey(),
      selected: true,
      text,
      topicKey: topic.key,
      country,
      branding,
      brandingEdited: !!branding,
      intent,
      intentEdited: !!intent,
      tags,
      models,
      source: 'csv',
      original: { branding: null, intent: null },
    })
  })

  // Topics that only skipped rows used would show up empty in review.
  const used = new Set(out.map((r) => r.topicKey))
  return { drafts: { topics: topics.filter((t) => used.has(t.key)), rows: out }, issues, total: body.length, skipped }
}
