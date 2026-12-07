/**
 * Abuse guards for the public track endpoint: per-IP rate limits, same-page dedup, AI prefetch
 * detection and a per-workspace daily cap. State lives in this instance's memory, so the limits are
 * coarse per-instance guards rather than exact cross-instance counts, which is all they need to be.
 */
import { utcDay } from '@/lib/dates/utc'

export const TRACK_LIMITS = {
  MAX_REQUESTS_PER_IP_PER_MINUTE: 60,
  MAX_REQUESTS_PER_IP_PER_HOUR: 500,
  MAX_VISITS_PER_WORKSPACE_PER_DAY: 100000,
  /** The same IP hash on the same page within this window is one visit. */
  DUPLICATE_WINDOW_SECONDS: 30,
  CLEANUP_INTERVAL_MS: 60000,
}

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
/** Requests from one IP and referrer this close together are the AI prefetching, not a person. */
const PREFETCH_WINDOW_MS = 3000
const PREFETCH_MAX_AGE_MS = 10_000

const ipRateLimitStore = new Map<string, { count: number; resetAt: number; hourlyCount: number; hourlyResetAt: number }>()
/** `${ipHash}:${pagePath}` -> last visit time. */
const recentVisitsStore = new Map<string, number>()
/** `${ipHash}:${referrerHash}` -> first visit of the current burst. */
const prefetchDetectionStore = new Map<string, { firstVisitTime: number; visitCount: number }>()
/**
 * workspaceId -> visits on `day` (UTC). One entry per workspace, replaced when the day changes, so
 * the map never outgrows the number of workspaces sending traffic and needs no cleanup.
 */
const workspaceDailyCounts = new Map<string, { day: string; count: number }>()

let lastCleanup = Date.now()


/** Drop expired entries, at most once per CLEANUP_INTERVAL_MS. */
export function cleanupTrackGuards(): void {
  const now = Date.now()
  if (now - lastCleanup < TRACK_LIMITS.CLEANUP_INTERVAL_MS) return
  lastCleanup = now

  for (const [key, value] of ipRateLimitStore.entries()) {
    if (now > value.hourlyResetAt) ipRateLimitStore.delete(key)
  }
  const duplicateWindowMs = TRACK_LIMITS.DUPLICATE_WINDOW_SECONDS * 1000
  for (const [key, timestamp] of recentVisitsStore.entries()) {
    if (now - timestamp > duplicateWindowMs) recentVisitsStore.delete(key)
  }
  for (const [key, value] of prefetchDetectionStore.entries()) {
    if (now - value.firstVisitTime > PREFETCH_MAX_AGE_MS) prefetchDetectionStore.delete(key)
  }
}

/** Count this request against the IP's minute and hour windows. */
export function checkIPRateLimit(ipHash: string): { allowed: boolean; reason?: string } {
  const now = Date.now()
  const record = ipRateLimitStore.get(ipHash)

  if (!record) {
    ipRateLimitStore.set(ipHash, { count: 1, resetAt: now + MINUTE_MS, hourlyCount: 1, hourlyResetAt: now + HOUR_MS })
    return { allowed: true }
  }

  if (now > record.resetAt) {
    record.count = 1
    record.resetAt = now + MINUTE_MS
  } else {
    record.count++
    if (record.count > TRACK_LIMITS.MAX_REQUESTS_PER_IP_PER_MINUTE) {
      return { allowed: false, reason: `Rate limit exceeded: ${TRACK_LIMITS.MAX_REQUESTS_PER_IP_PER_MINUTE} requests per minute` }
    }
  }

  if (now > record.hourlyResetAt) {
    record.hourlyCount = 1
    record.hourlyResetAt = now + HOUR_MS
  } else {
    record.hourlyCount++
    if (record.hourlyCount > TRACK_LIMITS.MAX_REQUESTS_PER_IP_PER_HOUR) {
      return { allowed: false, reason: `Rate limit exceeded: ${TRACK_LIMITS.MAX_REQUESTS_PER_IP_PER_HOUR} requests per hour` }
    }
  }

  ipRateLimitStore.set(ipHash, record)
  return { allowed: true }
}

/** True when this IP hit this page within the duplicate window; otherwise records the visit. */
export function isDuplicateVisit(ipHash: string, pagePath: string): boolean {
  const key = `${ipHash}:${pagePath}`
  const now = Date.now()
  const lastVisit = recentVisitsStore.get(key)
  if (lastVisit && now - lastVisit < TRACK_LIMITS.DUPLICATE_WINDOW_SECONDS * 1000) return true
  recentVisitsStore.set(key, now)
  return false
}

/**
 * Record an AI-referred request. Only the first request of a burst from one IP and referrer is the
 * person; the rest arrive within PREFETCH_WINDOW_MS and are the assistant prefetching the page.
 */
export function notePrefetch(key: string): { prefetch: true; visitCount: number; sinceFirstMs: number } | { prefetch: false } {
  const now = Date.now()
  const existing = prefetchDetectionStore.get(key)
  if (existing) {
    const sinceFirstMs = now - existing.firstVisitTime
    if (sinceFirstMs < PREFETCH_WINDOW_MS) {
      existing.visitCount++
      return { prefetch: true, visitCount: existing.visitCount, sinceFirstMs }
    }
  }
  prefetchDetectionStore.set(key, { firstVisitTime: now, visitCount: 1 })
  return { prefetch: false }
}

export function checkWorkspaceDailyLimit(workspaceId: string, now = Date.now()): { allowed: boolean; count: number } {
  const entry = workspaceDailyCounts.get(workspaceId)
  const count = entry && entry.day === utcDay(now) ? entry.count : 0
  return { allowed: count < TRACK_LIMITS.MAX_VISITS_PER_WORKSPACE_PER_DAY, count }
}

export function incrementWorkspaceDailyCount(workspaceId: string, now = Date.now()): void {
  const day = utcDay(now)
  const entry = workspaceDailyCounts.get(workspaceId)
  if (entry && entry.day === day) entry.count++
  else workspaceDailyCounts.set(workspaceId, { day, count: 1 })
}
