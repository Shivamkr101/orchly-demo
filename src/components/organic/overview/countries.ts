/*
 * Country labels for the organic cards. Search Console reports ISO 3166 alpha-3 codes ("usa"),
 * Google Analytics reports English names ("United States"); both come out as a name and a flag.
 * The table covers the countries that carry nearly all traffic; anything else falls back to its
 * code or name, without a flag.
 */
const A3_TO_A2: Record<string, string> = {
  usa: 'US', gbr: 'GB', can: 'CA', aus: 'AU', ind: 'IN', deu: 'DE', fra: 'FR', esp: 'ES', ita: 'IT', nld: 'NL',
  bel: 'BE', che: 'CH', aut: 'AT', swe: 'SE', nor: 'NO', dnk: 'DK', fin: 'FI', irl: 'IE', prt: 'PT', pol: 'PL',
  cze: 'CZ', hun: 'HU', rou: 'RO', grc: 'GR', tur: 'TR', rus: 'RU', ukr: 'UA', isr: 'IL', are: 'AE', sau: 'SA',
  egy: 'EG', zaf: 'ZA', nga: 'NG', ken: 'KE', bra: 'BR', mex: 'MX', arg: 'AR', col: 'CO', chl: 'CL', per: 'PE',
  jpn: 'JP', kor: 'KR', chn: 'CN', hkg: 'HK', twn: 'TW', sgp: 'SG', mys: 'MY', idn: 'ID', tha: 'TH', vnm: 'VN',
  phl: 'PH', pak: 'PK', bgd: 'BD', lka: 'LK', npl: 'NP', nzl: 'NZ',
}

let displayNames: Intl.DisplayNames | null | undefined
const names = () => {
  if (displayNames === undefined) {
    try { displayNames = new Intl.DisplayNames(['en'], { type: 'region' }) } catch { displayNames = null }
  }
  return displayNames
}

let byName: Map<string, string> | undefined
const a2FromName = (name: string) => {
  if (!byName) {
    byName = new Map()
    for (const a2 of Object.values(A3_TO_A2)) {
      const n = names()?.of(a2)
      if (n) byName.set(n.toLowerCase(), a2)
    }
  }
  return byName.get(name.toLowerCase())
}

const toA2 = (v: string) => A3_TO_A2[v.toLowerCase()] ?? a2FromName(v)

export function countryName(v: string): string {
  if (!v) return '(not set)'
  const a2 = A3_TO_A2[v.toLowerCase()]
  if (a2) return names()?.of(a2) ?? v.toUpperCase()
  return /^[a-z]{3}$/i.test(v) ? v.toUpperCase() : v
}

/** The flag emoji, built from the two regional-indicator letters. */
export function countryFlag(v: string): string | null {
  const a2 = v ? toA2(v) : undefined
  if (!a2) return null
  return String.fromCodePoint(...[...a2].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
}

/** Every country the table knows, as filter options (code value, English name), by name. */
export function countryOptions(): { value: string; label: string; flag: string | null }[] {
  return Object.keys(A3_TO_A2)
    .map((a3) => ({ value: a3, label: countryName(a3), flag: countryFlag(a3) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
