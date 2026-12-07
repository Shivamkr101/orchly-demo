/**
 * One canonical country name and flag for AI-traffic rows, whose sources send either ISO alpha-2
 * ("US") or full names ("United States"). `Intl.DisplayNames` knows every region and a flag is the two
 * letters as regional-indicator symbols, so no hand-kept map leaves a country as a bare code.
 */

/** Legacy spellings already stored in the data that Intl spells differently. */
const NAME_ALIASES: Record<string, string> = {
  'czech republic': 'CZ',
  'hong kong': 'HK',
  'myanmar': 'MM',
  'burma': 'MM',
  'uk': 'GB',
  'usa': 'US',
  'united states of america': 'US',
  'north korea': 'KP',
  'russia': 'RU',
  'vietnam': 'VN',
  'laos': 'LA',
  'syria': 'SY',
  'macau': 'MO',
  'ivory coast': 'CI',
  'cape verde': 'CV',
  'east timor': 'TL',
  'swaziland': 'SZ',
  // Renamed by CLDR, but still the spelling stored by older rows and most geo-IP providers.
  'turkey': 'TR',
  'macedonia': 'MK',
  'holland': 'NL',
  'south korea': 'KR',
}

/** Where Intl's spelling is technically right but reads oddly in a dashboard row. */
const DISPLAY_OVERRIDES: Record<string, string> = {
  MM: 'Myanmar',
  HK: 'Hong Kong',
  MO: 'Macau',
  CD: 'DR Congo',
  CI: 'Ivory Coast',
  PS: 'Palestine',
  TL: 'Timor-Leste',
}

/**
 * Withdrawn or CLDR-only codes that share a name with the live one — Soviet Union for Russia,
 * East Germany for Germany, 'UK' for 'GB', 'FX' for 'FR'. They must be skipped, not merely
 * deprioritised: whichever code wins the name decides the flag, and none of these has a flag glyph,
 * so letting one win renders two empty letter boxes instead of a flag. No geo lookup emits them.
 */
const DEPRECATED_CODES = new Set([
  'AN', 'BU', 'CS', 'DD', 'DY', 'FX', 'HV', 'NH', 'RH', 'SU', 'TP', 'UK', 'VD', 'YD', 'YU', 'ZR',
])

let codeToName: Map<string, string> | null = null
let nameToCode: Map<string, string> | null = null

/** Built once on first use: 676 lookups is cheap, but not worth paying at module import. */
function tables() {
  if (codeToName && nameToCode) return { codeToName, nameToCode }
  const c2n = new Map<string, string>()
  const n2c = new Map<string, string>()
  const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b)
      if (DEPRECATED_CODES.has(code)) continue
      let name: string | undefined
      try {
        name = regionNames.of(code)
      } catch {
        continue
      }
      // An unassigned code returns itself; a real one returns a name. 'ZZ' and friends are
      // placeholders for "we don't know", not places, and must not become a row with a flag.
      if (!name || name === code || name.includes('Unknown')) continue
      // Both spellings resolve to the same code, so a row stored either way still merges.
      n2c.set(name.toLowerCase(), code)
      const display = DISPLAY_OVERRIDES[code] ?? name
      c2n.set(code, display)
      n2c.set(display.toLowerCase(), code)
    }
  }
  for (const [name, code] of Object.entries(NAME_ALIASES)) n2c.set(name, code)
  codeToName = c2n
  nameToCode = n2c
  return { codeToName: c2n, nameToCode: n2c }
}

/** The ISO alpha-2 code for a name or code, or null when it is neither. */
function countryCode(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const { codeToName, nameToCode } = tables()
  const upper = trimmed.toUpperCase()
  if (upper.length === 2 && codeToName.has(upper)) return upper
  return nameToCode.get(trimmed.toLowerCase()) ?? null
}

/**
 * The one name every source's spelling of a country collapses to, so "US" and "United States" are a
 * single row rather than two. An unrecognised value is title-cased rather than dropped.
 */
export function normalizeCountryName(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const code = countryCode(trimmed)
  if (code) return tables().codeToName.get(code) ?? trimmed
  return trimmed
    .split(' ')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(' ')
}

/** Flag emoji for a country name or code. A flag IS the two letters as regional-indicator symbols. */
export function countryFlag(raw: string | null | undefined): string {
  const code = countryCode(raw)
  if (!code) return '\u{1F30D}'
  return String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65))
}
