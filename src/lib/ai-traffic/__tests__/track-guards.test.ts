import { describe, expect, it } from 'vitest'
import { TRACK_LIMITS, checkWorkspaceDailyLimit, incrementWorkspaceDailyCount } from '../track-guards'

const DAY_ONE = Date.parse('2026-09-29T10:00:00Z')
const LATE_DAY_ONE = Date.parse('2026-09-29T23:59:59Z')
const DAY_TWO = Date.parse('2026-09-30T00:00:01Z')
const LIMIT = TRACK_LIMITS.MAX_VISITS_PER_WORKSPACE_PER_DAY

/** The counter is module state, so each test uses its own workspace id. */
function fill(workspaceId: string, visits: number, at: number) {
  for (let i = 0; i < visits; i++) incrementWorkspaceDailyCount(workspaceId, at)
}

describe('workspace daily visit cap', () => {
  it('counts a workspace it has never seen from one', () => {
    expect(checkWorkspaceDailyLimit('ws-new', DAY_ONE)).toEqual({ allowed: true, count: 0 })
    incrementWorkspaceDailyCount('ws-new', DAY_ONE)
    expect(checkWorkspaceDailyLimit('ws-new', DAY_ONE)).toEqual({ allowed: true, count: 1 })
  })

  it('stops allowing visits once the cap is reached', () => {
    fill('ws-full', LIMIT - 1, DAY_ONE)
    expect(checkWorkspaceDailyLimit('ws-full', LATE_DAY_ONE).allowed).toBe(true)
    incrementWorkspaceDailyCount('ws-full', LATE_DAY_ONE)
    expect(checkWorkspaceDailyLimit('ws-full', LATE_DAY_ONE)).toEqual({ allowed: false, count: LIMIT })
  })

  it('keeps workspaces apart', () => {
    fill('ws-a', LIMIT, DAY_ONE)
    expect(checkWorkspaceDailyLimit('ws-a', DAY_ONE).allowed).toBe(false)
    expect(checkWorkspaceDailyLimit('ws-b', DAY_ONE).allowed).toBe(true)
  })

  it('starts again at the next UTC day', () => {
    fill('ws-roll', LIMIT, LATE_DAY_ONE)
    expect(checkWorkspaceDailyLimit('ws-roll', DAY_TWO)).toEqual({ allowed: true, count: 0 })
    incrementWorkspaceDailyCount('ws-roll', DAY_TWO)
    expect(checkWorkspaceDailyLimit('ws-roll', DAY_TWO).count).toBe(1)
  })
})
