/*
 * Design-system lint. Fails when code styles around the system instead of through it.
 * Spec: docs/platform/ui-conventions.md. Run: npm run lint:design [-- paths...]
 *
 *   palette      raw Tailwind colour classes (text-gray-500, bg-blue-50): use tokens or tone-*
 *   plain        bg-white / text-black: use background / foreground / primary tokens
 *   px           arbitrary pixel values (w-[13px]): use the scale
 *   hex          arbitrary colour classes (bg-[#f5f5f5]) and hsl(var(--x)) wrappers
 *   legacy       old token names (ink-*, viz-*, the numbered brand-* ramp)
 *   override     a className on a shared control restating what the control owns
 *                (height, padding, radius, border, background, shadow, font size or weight)
 *   checkbox     native <input type="checkbox">: use Checkbox
 *   blur         backdrop-blur: overlays dim with --scrim and surfaces are solid; nothing blurs
 *   dash         an em dash in UI code (src/components, src/app): copy the user reads
 *   heading      an h1/h2/h3 in UI code sizing itself (text-sm, text-lg...): use heading-page,
 *                heading-section or heading-group (or CardTitle / SectionHeader) so every title
 *                of a kind is the same size
 *   chart        chart code styling around the chart system (src/components/ui/charts): recharts
 *                imported directly, a hex colour, or a hand-picked var(--chart-N) in a file that
 *                draws a chart. Colours come from seriesColor / sequentialColor / emphasisColor or a
 *                meaning token (--metric-*, --owner-*, a status tone)
 *
 * A line can opt out with a trailing comment: // design-lint-ignore <rule> <reason>
 * src/components/ui is the system itself and is exempt from `override`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@babel/parser'

const FAMILY = 'gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const UTIL = 'text|bg|border(?:-[xytrbl])?|ring|ring-offset|inset-ring|outline|divide|fill|stroke|decoration|caret|accent|placeholder|from|via|to|shadow'
const CHECKS = {
  palette: new RegExp(`(^|[\\s:"'\`])!?(${UTIL})-(${FAMILY})-\\d{2,3}(/\\d+)?!?(?=$|[\\s"'\`])`),
  plain: new RegExp(`(^|[\\s:"'\`])!?(bg|text|border|ring|fill|stroke)-(white|black)(/\\d+)?!?(?=$|[\\s"'\`])`),
  px: /(^|[\s:"'`])!?-?[a-z][a-z-]*-\[\d+(\.\d+)?px\]/,
  hex: /-\[#[0-9a-fA-F]{3,8}\]|hsl\(var\(--/,
  // brand alone is the live pink token (--brand); only the old numbered ramp (brand-500) is legacy.
  legacy: new RegExp(`(^|[\\s:"'\`])!?(${UTIL})-((ink|viz)(-[a-z0-9]+)?|brand-\\d+)(/\\d+)?(?=$|[\\s"'\`])|var\\(--(ink|viz)-|var\\(--brand-\\d`),
  dash: /—/,
  blur: /(^|[\s:"'`])!?backdrop-blur/,
}
const CONTROLS = new Set([
  'Button', 'Input', 'Textarea', 'SelectTrigger', 'Combobox', 'Checkbox', 'Switch', 'Badge', 'Card',
  'DialogHeader', 'DialogFooter', 'DialogTitle', 'SheetHeader', 'SheetFooter', 'SheetTitle',
  'DropdownMenuItem', 'DropdownMenuContent', 'TabsTrigger',
])
const OWNED = /^!?(h-\d+(\.\d+)?|min-h-\d+|size-\d+(\.\d+)?|p[xy]?-\d+(\.\d+)?|rounded(-[a-z0-9]+)?|border(-[a-z]+)?(-\d+)?|bg-(?!transparent)[a-z-]+(\/\d+)?|shadow(-[a-z]+)?|text-(2xs|xs|xm|sm|base|lg|xl)|font-(normal|ui|medium|semibold|bold)|inset-ring(-[a-z-]+)?)!?$/

// A literal colour in chart code: a hex value, or a series slot picked by hand.
const CHART_COLOUR = /(^|[^&\w])#[0-9a-fA-F]{3}([0-9a-fA-F]{3}([0-9a-fA-F]{2})?)?\b|var\(--chart-(\d|other|seq)/

const HEADING_SIZE = /(^|\s)!?text-(xs|sm|base|lg|xl|2xl|3xl)!?(?=$|\s)/
// Every string literal inside a className value: "…", `…`, cn('…', cond && '…').
const classStrings = (v) => {
  const out = []
  const walkCls = (n) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walkCls)
    if (n.type === 'StringLiteral') out.push(n.value)
    else if (n.type === 'TemplateElement') out.push(n.value.raw)
    for (const k in n) if (!['loc', 'start', 'end', 'extra'].includes(k)) walkCls(n[k])
  }
  walkCls(v)
  return out
}

const findings = []
const add = (rule, file, line, text, src) => {
  const lineText = src.split('\n')[line - 1] ?? ''
  if (new RegExp(`design-lint-ignore\\s+${rule}\\b`).test(lineText)) return
  findings.push({ rule, file, line, text: text.trim().slice(0, 100) })
}

function lint(file) {
  const src = fs.readFileSync(file, 'utf8')
  let ast
  try { ast = parse(src, { sourceType: 'module', plugins: ['typescript', 'jsx'] }) } catch { return }
  const inUi = file.includes(`${path.sep}components${path.sep}ui${path.sep}`)
  const inCharts = file.includes(`${path.sep}components${path.sep}ui${path.sep}charts${path.sep}`)
  const imports = ast.program.body.filter((n) => n.type === 'ImportDeclaration')
  for (const imp of imports) {
    if (imp.source.value === 'recharts' && !inCharts && /src\/(components|app)\//.test(file)) add('chart', file, imp.loc.start.line, "import from 'recharts': draw it with @/components/ui/charts", src)
  }
  const drawsCharts = !inCharts && imports.some((imp) => imp.source.value === 'recharts' || imp.source.value === '@/components/ui/charts')
  const isUi = /src\/(components|app)\//.test(file) && !file.includes(`${path.sep}app${path.sep}api${path.sep}`) && !file.includes('.well-known')
  const visit = (n) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(visit)
    if (n.type === 'ImportDeclaration') return
    const text = n.type === 'StringLiteral' ? n.value : n.type === 'TemplateElement' ? n.value.raw : n.type === 'JSXText' ? n.value : null
    if (text != null && n.loc && drawsCharts && n.type !== 'JSXText' && CHART_COLOUR.test(text)) add('chart', file, n.loc.start.line, text, src)
    if (text != null && n.loc) {
      for (const [rule, re] of Object.entries(CHECKS)) {
        if (rule !== 'dash' && n.type === 'JSXText') continue
        if (rule === 'dash' && !isUi) continue
        if (re.test(text)) add(rule, file, n.loc.start.line, text, src)
      }
    }
    if (n.type === 'JSXOpeningElement' && n.name.type === 'JSXIdentifier') {
      const attr = (name) => n.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name)
      if (n.name.name === 'input' && attr('type')?.value?.value === 'checkbox') add('checkbox', file, n.loc.start.line, '<input type="checkbox">', src)
      const cls = attr('className')
      if (isUi && /^h[123]$/.test(n.name.name) && cls?.value) {
        const sized = classStrings(cls.value).flatMap((c) => c.split(/\s+/)).filter((t) => HEADING_SIZE.test(t))
        if (sized.length) add('heading', file, n.loc.start.line, `<${n.name.name}> ${sized.join(' ')}`, src)
      }
      if (!inUi && CONTROLS.has(n.name.name) && cls?.value?.type === 'StringLiteral') {
        const owned = cls.value.value.split(/\s+/).filter((t) => OWNED.test(t))
        if (owned.length) add('override', file, n.loc.start.line, `<${n.name.name}> ${owned.join(' ')}`, src)
      }
    }
    for (const k in n) if (!['loc', 'start', 'end', 'extra'].includes(k)) visit(n[k])
  }
  visit(ast.program)
}

const walk = (p) => {
  const st = fs.statSync(p)
  if (st.isDirectory()) for (const f of fs.readdirSync(p)) walk(path.join(p, f))
  else if (/\.(tsx?|jsx?)$/.test(p) && !p.endsWith('.d.ts')) lint(p)
}
const targets = process.argv.slice(2).filter((a) => !a.startsWith('--'))
for (const t of targets.length ? targets : ['src']) walk(t)

// Emails cannot use CSS variables; their palette is deliberate.
const EXEMPT = [/src\/emails\//, /src\/inngest\//, /lib\/theme\/palette\.ts$/, /lib\/team\/invite-email\.ts$/]
// The public shared report is a slide deck: its titles are responsive display type (text-lg up to
// text-3xl by breakpoint) and are printed to PDF, so the app's heading scale does not apply there.
const EXEMPT_RULE = { heading: [/src\/app\/share\//] }
const real = findings.filter((f) => !EXEMPT.some((re) => re.test(f.file)) && !(EXEMPT_RULE[f.rule] ?? []).some((re) => re.test(f.file)))
const byRule = {}
for (const f of real) (byRule[f.rule] ??= []).push(f)
if (process.argv.includes('--summary')) {
  for (const [rule, list] of Object.entries(byRule)) console.log(`${rule.padEnd(9)} ${list.length}`)
} else {
  for (const f of real) console.log(`${f.file}:${f.line}  ${f.rule}  ${f.text}`)
  console.log(`\n${real.length} problems` + (real.length ? `: ${Object.entries(byRule).map(([r, l]) => `${r} ${l.length}`).join(', ')}` : ''))
}
process.exit(real.length ? 1 : 0)
