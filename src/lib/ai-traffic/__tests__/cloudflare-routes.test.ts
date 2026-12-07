import { describe, expect, it } from 'vitest'
import { trackedDomains, workerRouteIds } from '../cloudflare-routes'

const WORKER = 'orchly-ai-traffic-1234abcd'

describe('trackedDomains', () => {
  it('reads the tracked_domains a connection stores', () => {
    expect(trackedDomains({ worker_name: WORKER, tracked_domains: ['example.com', 'shop.example.com'] })).toEqual([
      'example.com',
      'shop.example.com',
    ])
  })

  it('also reads a bare domain, without repeating one', () => {
    expect(trackedDomains({ domain: 'example.com', tracked_domains: ['example.com'] })).toEqual(['example.com'])
    expect(trackedDomains({ domain: 'example.com' })).toEqual(['example.com'])
  })

  it('is empty for a config without domains or of the wrong shape', () => {
    expect(trackedDomains(null)).toEqual([])
    expect(trackedDomains({ tracked_domains: 'example.com' })).toEqual([])
  })
})

describe('workerRouteIds', () => {
  const routes = {
    result: [
      { id: 'r1', pattern: 'example.com/*', script: WORKER },
      { id: 'r2', pattern: 'shop.example.com/*', script: WORKER },
      { id: 'r3', pattern: 'example.com/blog/*', script: WORKER },
      { id: 'r4', pattern: 'example.com/*', script: 'customers-own-worker' },
      { id: 'r5', pattern: 'other.example.com/*', script: WORKER },
    ],
  }

  it('picks the routes the connect flow gave this Worker for every tracked domain', () => {
    expect(workerRouteIds(routes, WORKER, ['example.com', 'shop.example.com'])).toEqual(['r1', 'r2'])
  })

  it('leaves routes of other Workers, other domains and hand-made patterns alone', () => {
    expect(workerRouteIds(routes, WORKER, ['example.com'])).toEqual(['r1'])
    expect(workerRouteIds(routes, WORKER, [])).toEqual([])
  })

  it('is empty when Cloudflare answers with something unexpected', () => {
    expect(workerRouteIds({ result: null }, WORKER, ['example.com'])).toEqual([])
    expect(workerRouteIds('oops', WORKER, ['example.com'])).toEqual([])
  })
})
