// Mints a session for a local test user so the perf and agent-bench harnesses can drive the app
// without sending email: service role -> generateLink(magiclink) -> verifyOtp -> @supabase/ssr cookies.
// Run against your own development project only. The user comes from PERF_USER_EMAIL in .env.local.
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter(l => l.includes('=') && !l.startsWith('#'))
    .map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
)

const url = env.NEXT_PUBLIC_SUPABASE_URL
const ref = new URL(url).hostname.split('.')[0]
const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const anon = createClient(url, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, flowType: 'implicit' },
})

const email = env.PERF_USER_EMAIL
if (!email) { console.error('Set PERF_USER_EMAIL in .env.local'); process.exit(1) }

const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
if (linkErr) { console.error('generateLink failed:', linkErr.message); process.exit(1) }

const tokenHash = linkData.properties.hashed_token
const { data: sess, error: otpErr } = await anon.auth.verifyOtp({ token_hash: tokenHash, type: 'email' })
if (otpErr) { console.error('verifyOtp failed:', otpErr.message); process.exit(1) }

const session = sess.session
console.log('session ok for', session.user.email, 'expires', new Date(session.expires_at * 1000).toISOString())

// Find the user's workspaces (slug needed for routes)
const { data: members } = await admin
  .from('workspace_members')
  .select('workspace_id, workspaces ( id, slug, name )')
  .eq('user_id', session.user.id)
const workspaces = (members || []).map(m => m.workspaces).filter(Boolean)
console.log('workspaces:', workspaces.map(w => w.slug).join(', '))

// Serialize the session the way @supabase/ssr createBrowserClient stores it:
// cookie name sb-<ref>-auth-token, value "base64-" + base64url(JSON), chunked at 3180 chars.
const payload = JSON.stringify(session)
const b64 = 'base64-' + Buffer.from(payload, 'utf8').toString('base64url')
const MAX = 3180
const cookies = []
if (b64.length <= MAX) {
  cookies.push({ name: `sb-${ref}-auth-token`, value: b64 })
} else {
  for (let i = 0; i * MAX < b64.length; i++) {
    cookies.push({ name: `sb-${ref}-auth-token.${i}`, value: b64.slice(i * MAX, (i + 1) * MAX) })
  }
}

writeFileSync(new URL('./session.json', import.meta.url), JSON.stringify({
  cookies,
  workspaces,
  expires_at: session.expires_at,
}, null, 2))
console.log('wrote session.json with', cookies.length, 'cookie chunk(s)')
