/**
 * POST /api/ai-traffic/track: visits from the WordPress plugin, the Cloudflare Worker, the Vercel
 * middleware and manual log forwarders. Takes one event or an array of up to 1000, in camelCase
 * (url, userAgent, statusCode) or the manual setup's snake_case (request_path, user_agent,
 * status_code). The response shapes are a public contract with deployed trackers.
 */
import { NextRequest, NextResponse, after } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin'
import { log } from '@/lib/log'
import { ingestVisits } from '@/lib/ai-traffic/ingest'
import { countryFromHeaders } from '@/lib/ai-traffic/geo'
import { requestIp } from '@/lib/security/request-ip'
import { cleanupTrackGuards } from '@/lib/ai-traffic/track-guards'
import { authenticateTrackRequest } from '@/lib/ai-traffic/track-connection'
import { processTrackEvent, type TrackRequest } from '@/lib/ai-traffic/track'

const logger = log.child({ route: 'ai-traffic/track' })

const MAX_BATCH = 1000

// Framer, Webflow and other browser-side senders post cross-origin.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  'Access-Control-Max-Age': '86400',
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders })
}

export async function POST(request: NextRequest) {
  try {
    cleanupTrackGuards()
    // Created per request, not at import: the build loads this module without the secrets.
    const supabaseAdmin = getSupabaseAdmin()

    // Read as text: a plugin signature covers the exact bytes.
    const rawText = await request.text()
    const auth = await authenticateTrackRequest(supabaseAdmin, request, rawText)
    if (!auth.ok) {
      if (auth.reason === 'signature') {
        return NextResponse.json({ error: auth.error }, { status: 401, headers: corsHeaders })
      }
      if (auth.reason === 'missing_key') {
        return NextResponse.json({ error: 'Missing API key' }, { status: 401, headers: corsHeaders })
      }
      return NextResponse.json({
        error: 'Invalid API key or integration not found',
        message: 'The API key does not match any active integration. Please check your API key or create a new integration.',
        hint: 'Go to Orchly dashboard → AI Traffic → Settings → API Keys',
      }, { status: 401, headers: corsHeaders })
    }
    const { connection } = auth

    // The plugin always signs, so a WordPress key sent in the clear is not the plugin.
    if (!auth.signed && connection.platform === 'wordpress') {
      return NextResponse.json(
        { error: 'WordPress sends signed requests. Update the Orchly plugin.' },
        { status: 401, headers: corsHeaders },
      )
    }

    let rawBody: unknown
    try {
      rawBody = JSON.parse(rawText)
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: corsHeaders })
    }
    const isBatch = Array.isArray(rawBody)
    const events: unknown[] = Array.isArray(rawBody) ? rawBody : [rawBody]
    if (events.length > MAX_BATCH) {
      return NextResponse.json({
        error: 'Batch too large',
        message: `Maximum ${MAX_BATCH} events per request`,
      }, { status: 400, headers: corsHeaders })
    }

    const req: TrackRequest = {
      connection,
      // Every event in a batch arrives on the same HTTP connection, so they share this.
      edgeCountry: countryFromHeaders(request.headers),
      requestIp: requestIp(request.headers),
      pending: [],
      verifications: [],
    }
    const results = await Promise.all(events.map((event, index) => processTrackEvent(event, index, req)))

    // after() lets the platform finish these once the response is sent; a bare promise can be
    // dropped when a serverless function is frozen right after it responds.
    if (req.pending.length) {
      after(async () => {
        try {
          await Promise.all(req.verifications)
          await ingestVisits(req.pending)
        } catch (err) {
          logger.error('ingest failed', err, { workspace_id: connection.workspace_id })
        }
      })
    }

    // A connection is created as 'pending' and flips to 'active' on its first stored visit.
    if (req.pending.length && connection.config?.status === 'pending') {
      const config = connection.config
      after(async () => {
        try {
          await supabaseAdmin
            .from('connections')
            .update({
              config: { ...config, status: 'active', last_sync_at: new Date().toISOString() },
              last_used_at: new Date().toISOString(),
            })
            .eq('id', connection.id)
        } catch (err) {
          logger.error('connection activation failed', err, { workspace_id: connection.workspace_id })
        }
      })
    }

    if (!isBatch) {
      const result = results[0]
      if (result.success) return NextResponse.json(result, { headers: corsHeaders })
      const why = String(result.reason ?? result.error ?? '').toLowerCase()
      const status = why.includes('rate limit') || why.includes('limit reached') ? 429 : 400
      return NextResponse.json(result, { status, headers: corsHeaders })
    }

    return NextResponse.json({
      success: true,
      processed: results.length,
      stored: results.filter((r) => r.success && r.stored).length,
      filtered: results.filter((r) => r.success && !r.stored).length,
      errors: results.filter((r) => !r.success).length,
      results,
    }, { headers: corsHeaders })
  } catch (error) {
    await logger.error('Track visit failed', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders })
  }
}

/** Health check for trackers and uptime monitors. */
export async function GET() {
  return NextResponse.json({
    status: 'ok',
    endpoint: 'AI Traffic Tracking',
    version: '2.0.0',
    description: 'Tracks AI bot visits and AI-referred human traffic only',
  }, { headers: corsHeaders })
}
