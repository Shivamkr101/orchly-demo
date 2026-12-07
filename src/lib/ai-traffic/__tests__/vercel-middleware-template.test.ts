import { describe, expect, it } from 'vitest'
import { VERCEL_MIDDLEWARE_PATH, generateVercelMiddleware } from '../vercel-middleware-template'

const WS = '00000000-0000-0000-0000-000000000000'

describe('generateVercelMiddleware', () => {
  const file = generateVercelMiddleware(WS)

  it('reads the key from the project variable and never carries one, since it goes into source control', () => {
    expect(file).toContain('process.env.ORCHLY_API_KEY')
    expect(file).not.toMatch(/orchly_vercel_/)
  })

  it('reports for this workspace after the response, without APIs Next 15 removed', () => {
    expect(file).toContain(`workspaceId: '${WS}'`)
    expect(file).toContain('event.waitUntil(trackVisit(request))')
    expect(file).not.toMatch(/request\.(ip|geo)\b/)
  })

  it('is placed where Next looks for middleware', () => {
    expect(VERCEL_MIDDLEWARE_PATH).toBe('middleware.ts')
  })
})
