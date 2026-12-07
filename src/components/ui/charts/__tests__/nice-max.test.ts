import { describe, expect, it } from 'vitest'
import { niceMax } from '../format'

describe('niceMax', () => {
  it('rounds an axis ceiling up to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect([84, 43, 12, 100, 7.3, 0.4, 250].map(niceMax)).toEqual([100, 50, 20, 100, 10, 0.5, 250])
  })
  it('falls back to 1 for empty or invalid data', () => {
    expect(niceMax(0)).toBe(1)
    expect(niceMax(Number.NaN)).toBe(1)
  })
})
