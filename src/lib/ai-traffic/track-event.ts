/**
 * The body of one event posted to /api/ai-traffic/track. Our trackers (Cloudflare Worker, Vercel
 * middleware, WordPress plugin) send camelCase; hand-built senders may use the snake_case shape of a
 * raw access-log line. Both are read here into one visit.
 */
import { z } from 'zod'

/** The visit the track route classifies and stores. */
interface TrackVisit {
  url: string
  path?: string
  userAgent: string
  ip?: string
  referrer?: string
  timestamp?: string
  statusCode?: number
  country?: string
}

// Senders write null for "none" as often as they leave a field out, so both mean absent.
const text = z.string().nullish()

/**
 * Trackers send the response status as a number. A three-digit string is read as that number;
 * anything else is refused, because the analytics column is numeric and would otherwise store 0.
 */
const NOT_A_STATUS = { message: 'must be an HTTP status code' }
const httpStatus = z
  .union([z.number(), z.string().regex(/^\d{3}$/).transform(Number)], { errorMap: () => NOT_A_STATUS })
  .pipe(z.number().int(NOT_A_STATUS).min(100, NOT_A_STATUS).max(599, NOT_A_STATUS))
  .nullish()

const trackEventSchema = z.object({
  url: text,
  path: text,
  userAgent: text,
  ip: text,
  referrer: text,
  country: text,
  timestamp: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be a date').nullish(),
  statusCode: httpStatus,
  status_code: httpStatus,
  request_path: text,
  query_string: text,
  hostname: text,
  user_agent: text,
  client_ip: text,
})

type TrackEvent = z.infer<typeof trackEventSchema>

export type ParsedTrackEvent = { ok: true; visit: TrackVisit } | { ok: false; error: string }

export function parseTrackEvent(raw: unknown): ParsedTrackEvent {
  const parsed = trackEventSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue.path.join('.')
    return { ok: false, error: `Invalid event: ${field ? `${field} ` : ''}${issue.message}` }
  }
  // Decided on the raw keys, not their values: a camelCase sender always sends both, even empty.
  const camelCase = typeof raw === 'object' && raw !== null && 'url' in raw && 'userAgent' in raw
  return { ok: true, visit: camelCase ? fromCamelCase(parsed.data) : fromAccessLog(parsed.data) }
}

function fromCamelCase(e: TrackEvent): TrackVisit {
  return {
    url: e.url ?? '',
    path: e.path ?? undefined,
    userAgent: e.userAgent ?? '',
    ip: e.ip ?? undefined,
    referrer: e.referrer ?? undefined,
    timestamp: e.timestamp ?? undefined,
    statusCode: e.statusCode ?? undefined,
    country: e.country ?? undefined,
  }
}

/** The access-log shape carries no country; the route falls back to the edge header or a lookup. */
function fromAccessLog(e: TrackEvent): TrackVisit {
  let url = e.url
  if (!url && e.hostname && e.request_path) {
    const path = e.request_path.startsWith('/') ? e.request_path : `/${e.request_path}`
    const query = e.query_string ? `?${e.query_string}` : ''
    url = `https://${e.hostname}${path}${query}`
  }
  return {
    url: url || e.request_path || '',
    path: e.path || e.request_path || undefined,
    userAgent: e.userAgent || e.user_agent || '',
    ip: e.ip || e.client_ip || undefined,
    referrer: e.referrer || undefined,
    timestamp: e.timestamp ?? undefined,
    statusCode: e.statusCode || e.status_code || undefined,
  }
}
