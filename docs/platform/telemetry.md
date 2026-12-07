# Install ping

Self-hosted installs send Orchly one small report a day, so we know which versions are in use and
can warn installs about security fixes. It is on by default and one setting turns it off.

## What is sent

Once a day (04:17 UTC), from the Inngest function `install-ping` (`src/inngest/install-ping.ts`), to
`https://app.orchly.ai/api/telemetry/install`:

| Field | Example | Where it comes from |
|---|---|---|
| `install_id` | `6f1c2e9a-…` | Random, created once in `instance_settings.install_id` |
| `version` | `1.0.0` | `package.json` |
| `edition` | `community` or `enterprise` | Whether the build contains the paid features (`@edition/build`) |
| `deploy_path` | `docker`, `vercel`, `cloudflare`, `other` | The runtime; the Docker image sets `ORCHLY_DEPLOY_PATH=docker` |
| `domain` | `orchly.example.com` | The host of `NEXT_PUBLIC_APP_URL` |
| `workspaces`, `users`, `tracked_prompts` | `3`, `5`, `120` | Row counts |

Never customer data, prompts, answers, emails, names or keys. The endpoint accepts exactly these
fields (`installPingSchema` in `src/lib/telemetry/install-ping.ts`) and drops anything else.

## Turning it off

Set `ORCHLY_TELEMETRY_DISABLED=1` and restart. The function is then not registered at all. Orchly
Cloud never sends a ping.

## Release and security update emails

Separate from the ping, and off until the owner asks: Settings, Install, Status has a "Release and
security updates" form. Subscribing sends the email address, an optional company name and the
install id to `https://app.orchly.ai/api/telemetry/updates`; Unsubscribe removes them. The install
keeps a copy in `instance_settings.updates_email` and `updates_company` so the page can show where
emails go (`src/lib/telemetry/update-contacts.ts`). The daily ping never carries them, and
`ORCHLY_TELEMETRY_DISABLED` does not affect them.

## On Orchly Cloud

Pings land in `install_pings`, one row per install, and update-email contacts in
`install_update_contacts`, one row per subscribed install. Both show in Orchly Cloud's admin console. The endpoint is public, Cloud only, and rate limited per address.
