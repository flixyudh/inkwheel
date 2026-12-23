# syntax=docker/dockerfile:1.7
# One build for every Inkwheel service. Each target sets the service it runs; all settings come from
# the .env file at run time (docker compose env_file), never from this file.

FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

# Dependencies (cached while the lockfile is unchanged).
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/sim/package.json packages/sim/
COPY packages/catalog/package.json packages/catalog/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/proto/package.json packages/proto/
COPY packages/core/package.json packages/core/
COPY services/api/package.json services/api/
COPY services/game/package.json services/game/
COPY services/realtime/package.json services/realtime/
COPY services/worker/package.json services/worker/
COPY services/admin/package.json services/admin/
COPY apps/client/package.json apps/client/
COPY apps/admin/package.json apps/admin/
RUN pnpm install --frozen-lockfile

FROM deps AS source
COPY . .

# Browser builds: the game (served by Caddy) and the admin panel (served by the admin service).
FROM source AS web
RUN pnpm --filter @inkwheel/client build && pnpm --filter @inkwheel/admin-ui build

# Server runtime: TypeScript runs through tsx, so the shared packages need no separate build.
FROM source AS server
ENV NODE_ENV=production
RUN pnpm -r --filter "./services/**" run typecheck \
  && mkdir -p /data/exports /data/outbox /data/geoip && chown -R node /data
USER node

FROM server AS api
ENV SERVICE_NAME=api
WORKDIR /app/services/api
CMD ["/app/node_modules/.bin/tsx", "src/main.ts"]

FROM server AS game
ENV SERVICE_NAME=game
WORKDIR /app/services/game
CMD ["/app/node_modules/.bin/tsx", "src/index.ts"]

FROM server AS realtime
ENV SERVICE_NAME=realtime
WORKDIR /app/services/realtime
CMD ["/app/node_modules/.bin/tsx", "src/index.ts"]

FROM server AS worker
ENV SERVICE_NAME=worker
WORKDIR /app/services/worker
CMD ["/app/node_modules/.bin/tsx", "src/index.ts"]

FROM server AS admin
ENV SERVICE_NAME=admin
COPY --from=web --chown=node /app/apps/admin/dist /app/apps/admin/dist
WORKDIR /app/services/admin
CMD ["/app/node_modules/.bin/tsx", "src/main.ts"]

# Web server: TLS, the game files and the routes to each service.
FROM caddy:2-alpine AS caddy
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=web /app/apps/client/dist /srv/client

# Nightly encrypted database dumps, kept 30 days (Privacy spec, Retention). The Debian image already
# has pg_dump 17 and openssl.
FROM postgres:17 AS backup
COPY infra/backup.sh /usr/local/bin/backup.sh
RUN chmod +x /usr/local/bin/backup.sh
CMD ["/usr/local/bin/backup.sh"]
