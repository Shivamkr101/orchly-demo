# Stored credentials

Integration credentials are encrypted in the app with AES-256-GCM before they reach Postgres
(`src/lib/crypto/secret-box.ts`).
Format `v2.<kid>.<iv>.<ct+tag>`; legacy `v1.` (outreach) still opens. Readers accept plaintext too.

| Where | What is sealed | AAD |
|---|---|---|
| `connections.oauth_data` | access_token, refresh_token, id_token, api_key | `connections.oauth_data.<field>` |
| `connections.config` | api_key, apiKey, api_token, admin_api_key, password, ... | `connections.config.<field>` |
| `secrets.secret_value` | the whole value; `secret_hash` and `issued_key` set by the writer | `secrets.secret_value:<id>` |

Keys (same values in Vercel and in Supabase function secrets): `SECRETS_ENCRYPTION_KEY`
(+ `SECRETS_ENCRYPTION_KEY_ID`, default `k2`), `SECRETS_ENCRYPTION_PREVIOUS_KEYS` (`kid:secret,...`,
read-only), `OUTREACH_ENCRYPTION_KEY` (always `k1`, the active key when the first is unset).

## Browser access
Browser roles hold no grant on `connections.oauth_data` or `secrets.secret_value`.

## Key rotation
Set a new `SECRETS_ENCRYPTION_KEY` + `_KEY_ID`, move the old one into `SECRETS_ENCRYPTION_PREVIOUS_KEYS`,
deploy app and functions. Values sealed with the old key still open while it stays in
`SECRETS_ENCRYPTION_PREVIOUS_KEYS`; drop it only once none remain.

Platform API keys come only from env vars; none are stored in the database.
