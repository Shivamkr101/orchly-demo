import { describe, expect, it } from 'vitest'

import { ART } from '../art'
import { HELP_ARTICLES, HELP_BASE, helpUrl, type HelpArticleKey } from '../help'

/*
 * The registry is the only place a help link is written down, so the thing worth guarding is that
 * nobody hand-types a URL into it: every entry has to be a plain slug that resolves to one
 * orchly.ai/help address, and two surfaces must not quietly point at the same article under two
 * names.
 */
describe('help article registry', () => {
  const keys = Object.keys(HELP_ARTICLES) as HelpArticleKey[]

  it('has entries', () => {
    expect(keys.length).toBeGreaterThan(20)
  })

  it('stores plain slugs, not URLs or paths', () => {
    for (const key of keys) {
      expect(HELP_ARTICLES[key].slug, key).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  it('never lists the same article twice', () => {
    const slugs = keys.map((k) => HELP_ARTICLES[k].slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('builds one canonical url per article', () => {
    for (const key of keys) {
      expect(helpUrl(key)).toBe(`${HELP_BASE}/${HELP_ARTICLES[key].slug}/`)
    }
  })

  it('names a drawing that exists', () => {
    for (const key of keys) {
      expect(ART[HELP_ARTICLES[key].art], key).toBeTypeOf('function')
    }
  })

  /*
   * The footer gives each article one line and truncates what does not fit, so a label that runs
   * long does not wrap, it disappears. 34 characters is what fits a footer card at the narrower of
   * the two footer widths, measured rather than guessed: two columns of a 768px row, less the
   * drawing, the arrow and the padding.
   */
  it('keeps labels to one line, as a label rather than a sentence', () => {
    for (const key of keys) {
      const { label } = HELP_ARTICLES[key]
      expect(label.length, `${key} label`).toBeLessThanOrEqual(34)
      expect(label.endsWith('.'), `${key} label`).toBe(false)
      expect(label[0], `${key} label`).toBe(label[0].toUpperCase())
    }
  })
})
