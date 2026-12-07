/**
 * The track endpoint's per-event pipeline. Only two kinds of visit are stored: AI bots, and people
 * who arrived from an AI platform. Direct, search, social and non-AI bot traffic is answered and
 * dropped. Accepted visits are queued and written to Tinybird once per request by the route.
 */
import { createHmac } from 'crypto'
import { log } from '@/lib/log'
import { errorMessage } from '@/lib/errors'
import type { AiTrafficEvent } from '@/lib/tinybird/events'
import { toAiTrafficEvent } from './ingest'
import { normalizeCountryName } from './countries'
import { detectPlatformFromUtm } from './patterns'
import { verifyBot } from './verify-bot'
import { detectAIBot, detectPlatformFromReferrer, isAnyBot } from './visit-classify'
import {
  TRACK_LIMITS, checkIPRateLimit, checkWorkspaceDailyLimit, incrementWorkspaceDailyCount, isDuplicateVisit, notePrefetch,
} from './track-guards'
import type { TrackConnection } from './track-connection'
import { parseTrackEvent } from './track-event'

const logger = log.child({ route: 'ai-traffic/track' })

/** One entry of the response: whether the event was stored, and why not when it was not. */
export interface TrackResult {
  success: boolean
  index: number
  stored?: boolean
  error?: string
  reason?: string
  retryAfter?: number
  currentCount?: number
  visitorType?: string
  referrer?: string
  platform?: string | null
  country?: string | null
  isAIBot?: boolean
  isAIReferredHuman?: boolean
}

/** What the whole request shares, resolved once by the route. */
export interface TrackRequest {
  connection: TrackConnection
  /** The country of whoever made this HTTP request, from the CDN header. */
  edgeCountry: string | null
  /** The IP that made this HTTP request; a server-side sender forwards a different one per visit. */
  requestIp: string | null
  /** Accepted visits, flushed in one write after every event is processed. */
  pending: AiTrafficEvent[]
  /** Bot verifications the write waits for. */
  verifications: Promise<void>[]
}

/**
 * A short keyed hash of an IP (or a referrer, for the prefetch key), so neither is stored raw. The key
 * is VISITOR_HASH_SECRET, its own secret, so rotating any other credential leaves visitor counts alone;
 * without a key the hash could be reversed by enumerating IPs.
 */
function hashIP(ip: string): string {
  const key = process.env.VISITOR_HASH_SECRET
  if (!key) throw new Error('VISITOR_HASH_SECRET is not set, so visits cannot be recorded.')
  return createHmac('sha256', key).update(ip).digest('hex').substring(0, 16)
}

function pathOf(url: string, path: string | undefined): string {
  if (path) return path
  try {
    return new URL(url).pathname
  } catch {
    return '/'
  }
}

/** Classify one posted event and, when it is AI traffic, queue it on `req.pending`. Never throws. */
export async function processTrackEvent(rawEvent: unknown, index: number, req: TrackRequest): Promise<TrackResult> {
  const workspaceId = req.connection.workspace_id
  try {
    const parsed = parseTrackEvent(rawEvent && typeof rawEvent === 'object' ? rawEvent : {})
    if (!parsed.ok) return { success: false, index, error: parsed.error }
    const { url, path, userAgent, ip, referrer, timestamp, statusCode, country: providedCountry } = parsed.visit

    if (!url || !userAgent) {
      return { success: false, index, error: 'Missing required fields: url and userAgent are required' }
    }

    const ipHash = ip ? hashIP(ip) : 'unknown'

    const ipRateCheck = checkIPRateLimit(ipHash)
    if (!ipRateCheck.allowed) {
      logger.warn(`Rate limit exceeded for IP hash ${ipHash.substring(0, 8)}...`)
      return { success: false, index, stored: false, reason: ipRateCheck.reason, retryAfter: 60 }
    }

    const workspaceLimitCheck = checkWorkspaceDailyLimit(workspaceId)
    if (!workspaceLimitCheck.allowed) {
      logger.warn('Workspace daily limit reached', { workspace_id: workspaceId, visits: workspaceLimitCheck.count })
      return {
        success: false,
        index,
        stored: false,
        reason: `Daily visit limit reached (${TRACK_LIMITS.MAX_VISITS_PER_WORKSPACE_PER_DAY.toLocaleString()} per day)`,
        currentCount: workspaceLimitCheck.count,
      }
    }

    const bot = detectAIBot(userAgent)
    const { isAIBot } = bot
    let platform = bot.platform
    let botName = bot.botName
    let botType: string | null = bot.botType
    let referrerPlatformName: string | null = null
    let isAIReferredHuman = false

    if (!isAIBot) {
      if (isAnyBot(userAgent)) {
        return { success: true, index, stored: false, reason: 'Non-AI bot traffic is not tracked', visitorType: 'non-ai-bot' }
      }

      // ChatGPT's in-app browser often sends no Referer but tags every cited link with utm_source.
      const byReferrer = detectPlatformFromReferrer(referrer)
      const byUtm = byReferrer.isAIReferrer ? null : detectPlatformFromUtm(url)
      const refPlatform = byReferrer.platform ?? byUtm?.platform ?? null
      const platformName = byReferrer.platformName ?? byUtm?.platformName ?? null
      if (!byReferrer.isAIReferrer && !byUtm) {
        return {
          success: true,
          index,
          stored: false,
          reason: 'Only AI-referred human traffic is tracked',
          visitorType: 'human',
          referrer: referrer || 'direct',
        }
      }

      platform = refPlatform
      referrerPlatformName = platformName
      const burst = notePrefetch(`${ipHash}:${referrer ? hashIP(referrer) : 'no-referrer'}`)
      if (burst.prefetch) {
        logger.debug(`Detected prefetch from ${platformName}: ${burst.visitCount} requests within ${burst.sinceFirstMs}ms`)
      } else {
        isAIReferredHuman = true
        logger.debug(`Human visit from AI referrer: ${platformName} (${referrer})`)
      }
    }

    // A repeat request inside the prefetch window: the AI pulling the page just before its user
    // opens it, which is an assistant answering someone.
    const isPrefetch = !isAIBot && !isAIReferredHuman && referrerPlatformName !== null
    const visitorType = isAIBot || isPrefetch ? 'bot' : 'human'
    if (isPrefetch && referrerPlatformName) {
      platform = platform || 'chatgpt'
      botName = `${referrerPlatformName} Prefetch`
      botType = 'AI Citation'
    }

    const pagePath = pathOf(url, path)

    // The edge header describes whoever made this request, so it is the visitor's country only when
    // the event carries no IP or the request's own.
    let country = providedCountry ? normalizeCountryName(providedCountry) : null
    if (!country && (!ip || ip === req.requestIp)) country = req.edgeCountry

    const storedBotName = isAIBot || isPrefetch
      ? botName
      : (referrerPlatformName ? `${referrerPlatformName} Referral` : null)

    if (isDuplicateVisit(ipHash, pagePath)) {
      return { success: true, index, stored: false, reason: 'Duplicate visit within time window', visitorType, platform }
    }

    const event = toAiTrafficEvent({
      workspace_id: workspaceId,
      integration_id: req.connection.id,
      visited_at: timestamp ? new Date(timestamp) : new Date(),
      page_path: pagePath,
      page_url: url,
      visitor_type: visitorType,
      bot_platform: platform,
      bot_name: storedBotName,
      bot_type: isAIBot || isPrefetch ? (botType || 'Other') : 'Human Visit',
      country,
      status_code: statusCode || 200,
      referrer: referrer || '',
      ip_hash: ip ? hashIP(ip) : null,
      user_agent: userAgent,
    })
    req.pending.push(event)
    // Checked now, while the raw IP is in hand (only its hash is stored), but off the response path.
    // Humans and prefetches are not bots claiming a name, so they keep ''.
    if (isAIBot) req.verifications.push(verifyBot(storedBotName, ip).then((v) => { event.bot_verification = v }))

    incrementWorkspaceDailyCount(workspaceId)

    const logSource = isAIBot ? `AI bot (${botName})` : `AI-referred human from ${referrerPlatformName}`
    logger.debug(`Stored ${logSource} visit to ${pagePath}${country ? ` from ${country}` : ''}`)

    return { success: true, stored: true, index, visitorType, platform, country, isAIBot, isAIReferredHuman }
  } catch (error) {
    logger.error(`Error processing event ${index}`, error, { workspace_id: workspaceId })
    return { success: false, index, error: errorMessage(error, 'Internal error processing event') }
  }
}
