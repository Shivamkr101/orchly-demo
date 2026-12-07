# syntax=docker/dockerfile:1
# The Orchly app for Docker self-hosts (docs/platform/self-hosting-docker.md), built from whatever
# the checkout holds. Nothing install-specific is built in: the public config is read when the
# container runs (src/lib/public-env.ts), so one image serves any install.

ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# patch-package runs in postinstall and needs patches/ in place before npm ci.
COPY package.json package-lock.json .npmrc ./
COPY patches ./patches
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=6144
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# A few routes create a Supabase client at module load and refuse an empty URL or key. The real
# values are read at run time, so the build gets placeholders that never leave this step.
RUN NEXT_PUBLIC_SUPABASE_URL=https://build-placeholder.invalid NEXT_PUBLIC_SUPABASE_ANON_KEY=build-placeholder \
      SUPABASE_SERVICE_ROLE_KEY=build-placeholder npm run build
# The runtime image has no TypeScript tooling, so the schema migration ships as one bundled file.
RUN npx esbuild scripts/analytics/migrate-clickhouse.ts --bundle --platform=node --target=node24 \
      --format=esm --outfile=dist/migrate-clickhouse.mjs --log-level=warning

FROM ${NODE_IMAGE} AS runtime
# Chromium from Debian for reports and screenshots (src/lib/browser); fonts so pages render text.
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium ca-certificates fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    CHROME_PATH=/usr/bin/chromium \
    ORCHLY_DEPLOY_PATH=docker \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
# Root owns the app files; the server only writes to .next/cache.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/dist/migrate-clickhouse.mjs ./migrate-clickhouse.mjs
COPY --chmod=0755 scripts/docker/entrypoint.sh /usr/local/bin/orchly-entrypoint
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
# /api/health answers 200 only when Supabase and the analytics store both respond.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["orchly-entrypoint"]
