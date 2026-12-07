import { describe, expect, it } from 'vitest'
import { parseTrackEvent } from '../track-event'

const UA = 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)'
const AT = '2026-09-29T10:00:00.000Z'

describe('parseTrackEvent', () => {
  it('reads what the Cloudflare Worker sends', () => {
    const r = parseTrackEvent({
      workspaceId: 'ws', url: 'https://example.com/a', path: '/a', userAgent: UA, ip: '203.0.113.7',
      country: 'US', referrer: '', statusCode: 404, timestamp: AT,
    })
    expect(r).toEqual({
      ok: true,
      visit: { url: 'https://example.com/a', path: '/a', userAgent: UA, ip: '203.0.113.7', referrer: '', timestamp: AT, statusCode: 404, country: 'US' },
    })
  })

  it('reads what the Vercel middleware sends, which has no status code', () => {
    const r = parseTrackEvent({ workspaceId: 'ws', url: 'https://example.com/', path: '/', userAgent: UA, ip: 'unknown', referrer: '', timestamp: AT })
    expect(r.ok && r.visit.statusCode).toBeUndefined()
  })

  it('reads what the WordPress plugin sends, with ip and country left out', () => {
    const r = parseTrackEvent({ url: 'https://example.com/b', path: '/b', userAgent: UA, statusCode: 200, referrer: '', timestamp: '2026-09-29T10:00:00+00:00' })
    expect(r).toMatchObject({ ok: true, visit: { url: 'https://example.com/b', statusCode: 200, ip: undefined, country: undefined } })
  })

  it('builds the URL of an access-log line and drops its country', () => {
    const r = parseTrackEvent({
      hostname: 'example.com', request_path: 'docs', query_string: 'q=1', user_agent: UA, client_ip: '203.0.113.7',
      status_code: 301, referrer: null,
    })
    expect(r).toEqual({
      ok: true,
      visit: { url: 'https://example.com/docs?q=1', path: 'docs', userAgent: UA, ip: '203.0.113.7', referrer: undefined, timestamp: undefined, statusCode: 301 },
    })
  })

  it('reads a status code sent as a three-digit string as that number', () => {
    const r = parseTrackEvent({ url: 'https://example.com/', userAgent: UA, statusCode: '503' })
    expect(r.ok && r.visit.statusCode).toBe(503)
  })

  it.each([['abc'], [true], [0], [42.5], [{ code: 200 }]])('refuses the status code %j', (statusCode) => {
    expect(parseTrackEvent({ url: 'https://example.com/', userAgent: UA, statusCode })).toEqual({
      ok: false,
      error: 'Invalid event: statusCode must be an HTTP status code',
    })
  })

  it('refuses a timestamp that is not a date, and an event that is not an object', () => {
    expect(parseTrackEvent({ url: 'https://example.com/', userAgent: UA, timestamp: 'yesterday' })).toMatchObject({ ok: false })
    expect(parseTrackEvent(42)).toMatchObject({ ok: false })
  })
})
