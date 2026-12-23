# Inkwheel

Inkwheel is a browser racer where you draw your wheel. Up to 8 players race on one track, and bots fill the empty seats. You draw a shape on the pad at any time, and it becomes your new wheel. It runs in desktop and mobile browsers.

- 12 worlds with 5 tracks each, World Tour, Quick Play, Ranked, Friends rooms and live events.
- Levels, missions, Gold Pass, leagues, friends, clans, chat, inbox, web push and email.
- Cosmetics only. Nothing you buy makes you faster.
- Gems come from Saweria donations: 30% is kept and the rest becomes gems at Rp1,000 = 7 gems.
- An admin panel for moderation, support, orders, live-ops, privacy requests and staff.

The design specs are in `docs/spec/` (game design, client UI, backend, live-ops and admin, privacy). The Stitch screen references are in `docs/stitch/`.

## Repository layout

| Folder | What it holds |
|---|---|
| `apps/client` | The game: React 19, Babylon.js, Zustand, TanStack Query, i18next (English and Indonesian). |
| `apps/admin` | The admin panel UI, served at `/admin/`. |
| `services/api` | Fastify API: accounts, sign-in (Better Auth), shop, Saweria and KWS webhooks, social, legal pages. |
| `services/game` | Colyseus race server: matchmaking, rooms, the deterministic race, results. |
| `services/realtime` | WebSocket server for chat, presence and live updates. |
| `services/worker` | BullMQ jobs: email, push, seasons, leagues, data exports, deletions, alerts. |
| `services/admin` | Admin API with two-step sign-in, roles and an audit log. |
| `packages/sim` | The shared race simulation (Rapier deterministic physics, bots, strokes to wheels). `@inkwheel/sim/light` has no physics. |
| `packages/catalog` | 60 tracks, items, riders, missions, quick-chat lines and bot names. |
| `packages/config` | Live game config with defaults and checks. |
| `packages/core` | Settings read from the environment, logging, shared helpers. |
| `packages/db` | Kysely database layer, migrations and the banned-word importer. |
| `packages/proto` | Types shared by the client and servers. |
| `infra` | Dockerfile, Caddyfile, backup script and the end-to-end smoke test. |

## Deploy on your server

You need a Linux server with Docker and Docker Compose, and DNS for `inkwheel.yudi.page` pointing to it. Ports 80 and 443 must be open.

1. Copy the settings file and fill it in:

   ```sh
   cp .env.example .env
   ```

   Fill every empty value that has no "later" note: `POSTGRES_PASSWORD`, `VALKEY_PASSWORD`, `AUTH_SECRET`, `PLAYER_HASH_SECRET`, `BACKUP_PASSPHRASE`, `ADMIN_ALLOWED_IPS`, `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD`. Each line in `.env.example` says how to make its value. Each value is set once: the servers build the database, Valkey and site addresses from these parts.

2. Start everything:

   ```sh
   docker compose up -d --build
   ```

   This builds and starts 9 containers: postgres, valkey, api, game, realtime, worker, admin, caddy and backup. The api applies database migrations on start, and the other services wait until it is healthy. Caddy gets the TLS certificate from Let's Encrypt by itself.

3. Check that it runs:

   ```sh
   docker compose ps
   ```

   Every service should show `running`, and the api `healthy`. Open `https://inkwheel.yudi.page` in a browser.

4. Sign in to the admin panel at `https://inkwheel.yudi.page/admin/` from an address listed in `ADMIN_ALLOWED_IPS`. Other addresses get 404. The first sign-in uses the bootstrap email and password, then asks you to set a new password and set up two-step sign-in with an authenticator app. Remove the two bootstrap lines from `.env` afterwards.

5. Import the banned-word lists (see below).

Every container reads `.env` through `env_file`. Nothing is hard-coded in the compose file, the Dockerfile or the Caddyfile.

To update after a code change:

```sh
docker compose up -d --build
```

## Keys to add later

The game runs without these. Each feature stays off until its values are in `.env`. Restart with `docker compose up -d` after adding them.

| Feature | Values | URL to register with the provider |
|---|---|---|
| Saweria donations | `SAWERIA_PAGE_URL`, `SAWERIA_STREAM_KEY` | `https://inkwheel.yudi.page/v1/webhooks/saweria` |
| Parent consent (Kids Web Services) | `KWS_API_URL`, `KWS_CLIENT_ID`, `KWS_CLIENT_SECRET`, `KWS_WEBHOOK_SECRET` | `https://inkwheel.yudi.page/v1/webhooks/kws` |
| Sign in with Google, Discord (Apple is supported by the server but not shown in the app) | `*_CLIENT_ID`, `*_CLIENT_SECRET` | `https://inkwheel.yudi.page/v1/auth/callback/google` (and `/discord`). The buttons appear only once the pair is set. |
| Email | `SES_*` or `SMTP_URL` | **Needed for email sign-up**: players must open an emailed link before their first sign-in, and password resets use email too. Without it, emails are only written to the outbox volume. |
| Support emails into the queue | `SUPPORT_INBOUND_SECRET` | `https://inkwheel.yudi.page/v1/webhooks/support-email` |
| Web push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Make them with `npx web-push generate-vapid-keys`. |
| Ads | `ADSENSE_CLIENT_ID` | Also switch ads on in the admin panel's game config. Only adults see ads. |
| Country detection | `GEOIP_DB_PATH` or `COUNTRY_HEADER` | Put `GeoLite2-Country.mmdb` from a free MaxMind account in `./data/geoip/`. |
| Outage alerts | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | |

How a donation becomes gems: the shop shows an order code. The player donates on the Saweria page and puts that code in the donation message. The webhook checks the signature, matches the code, keeps 30% and grants the rest as gems. A donation without a code goes to Orders in the admin panel for review.

Leave `KWS_MOCK=false` in production. `true` only simulates parent checks on a test server.

## Accounts

Players start as a guest, or create an account with email and password (13 and older, confirmed by an emailed link), or sign in with Google or Discord. A guest who signs in keeps their progress. See `docs/content-guide.md` section 8 for the rules and rate limits.

## Behind Nginx Proxy Manager

The production compose file expects Nginx Proxy Manager (NPM) to be on a docker network called `nginx` and to end HTTPS. Caddy then serves plain HTTP inside that network and no ports are published on the host.

1. Create the network once if it does not exist: `docker network create nginx` (and attach your NPM container to it).
2. Fill in `.env` (`PUBLIC_HOST`, `ADMIN_ALLOWED_IPS`, ...) and run `docker compose up -d --build`.
3. In NPM add one **Proxy Host**:
   - Domain: your `PUBLIC_HOST`. Scheme `http`, Forward Hostname `inkwheel`, Forward Port `80`.
   - Turn on **Websockets Support** (racing and chat need it), **Block Common Exploits**, and on the SSL tab request a certificate with **Force SSL** and **HTTP/2**.
   - Advanced tab, optional: `proxy_read_timeout 3600s;` so quiet sockets are not cut after 60 s.
4. That one host serves everything: the game, `/v1` (API), `/game` and `/rt` (WebSockets) and `/admin`. Caddy routes them inside the network.
5. `/admin` opens only for the addresses in `ADMIN_ALLOWED_IPS`, judged by the visitor's real address from NPM. You can add an NPM **Access List** on top, but do not put it on the whole host (players need it open).

## Capacity (about 1,000 active players)

Measured on one 12-core development machine with `infra/load/run.sh 1000 60 4` (1,000 players in 60 s, each creating a guest, reading menus, joining a chat socket and finishing a quick race): no failed requests, API p99 under 100 ms, matchmaking p99 about 300 ms, and about 1,000 players racing at the same time on two race processes using 50 to 70% of one core each.

- One race process holds about 120 simultaneous rooms (about 950 racers) before its event loop saturates. The compose files run three (`game`, `game2`, `game3`; 2,000 players in 90 s finished 2,000/2,000 races with no errors, with all three at about 100% CPU and 100 to 170 ms event-loop lag at the peak, so add a fourth process before going past that); rooms are shared through Valkey, so players on either queue together. The race server logs `game event loop is lagging` when it nears its limit. To add a process, copy the `game3` service, give it `GAME_PUBLIC_ADDRESS: ${PUBLIC_HOST}/game/g4`, and add a matching `handle_path /game/g4/*` block and an extra `reverse_proxy` target in `infra/Caddyfile`.
- Postgres starts with `max_connections=250` and `shared_buffers=256MB`. Six services keep pools of up to 20 connections (`DATABASE_POOL_MAX`).
- If a CDN or load balancer sits in front of Caddy, set `TRUSTED_PROXIES` and `CLIENT_IP_HEADER` (see `.env.example`), or every player shares one address and the per-address limits hit them together.
- Load tests: `infra/load/run.sh [players] [rampSeconds] [processes]` (races) and `node infra/load/api-mix.mjs` (menus, chat). They hit the services directly, so run them against a development stack, never production.

## Banned words

Names, clan names and descriptions with banned words are refused when they are made. The English LDNOOBW list is seeded by the migrations. To add a list, one word or phrase per line:

```sh
docker compose cp list.txt api:/tmp/list.txt
docker compose exec -w /app/packages/db api /app/node_modules/.bin/tsx scripts/import-banned-words.ts /tmp/list.txt id
```

The last argument is `en`, `id` or `all`. You can also add and remove words in the admin panel under Moderation.

## Backups

The backup container dumps the database every `BACKUP_EVERY_HOURS` hours, encrypts it with `BACKUP_PASSPHRASE` (AES-256) and writes it to `./backups`. Dumps older than `BACKUP_KEEP_DAYS` days are deleted.

- Copy `./backups` to storage in a second region, for example with rclone.
- Keep the passphrase somewhere safe. Without it the backups can't be read.

To restore a dump, load `.env` first so the passphrase and database names are set:

```sh
set -a; . ./.env; set +a
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in backups/inkwheel-<time>.dump.enc \
  | docker compose exec -T postgres pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```

## Monitoring

- The api answers `GET /healthz` inside the private network, and `docker compose ps` shows it as healthy. Docker restarts any service that stops.
- The worker sends outage alerts to Telegram when the bot token and chat id are set.
- `docker compose logs -f <service>` shows JSON logs.

## Smoke test

After a deploy, this plays as a new guest through Caddy: boot, age check, a World Tour race to the finish, the chat socket, and an admin sign-in.

```sh
pnpm install
BASE=https://inkwheel.yudi.page node infra/smoke/e2e.mjs
```

To include the admin sign-in, run it from an allowed address and add `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `ADMIN_TOTP_SECRET` (the secret your authenticator app holds). The test makes a guest account and one race on the live server.

## Local development

Two compose files, one `.env` (copy `.env.example`; its last section holds the `DEV_*` settings). Each runs all 9 containers:

| Stack | Command | Address |
|---|---|---|
| Production | `docker compose up -d --build` | `https://inkwheel.yudi.page` (Caddy, HTTPS, ports 80 and 443) |
| Development | `docker compose -f docker-compose.dev.yml up -d --build` | `http://localhost:8000` (whole site), plus direct ports: api 8080, game 2567, realtime 8082, admin 8090, postgres 5434, valkey 6380 |

The dev stack is project `inkwheel-dev`, so its database and volumes are separate from production. It runs the built images (no hot reload); for hot reload run the services by hand as below.

To run services by hand you need Node 22 or newer, pnpm 10, PostgreSQL 17 and Valkey (or Redis) 7.

```sh
pnpm install
cp .env.example .env          # set POSTGRES_HOST=localhost, VALKEY_HOST=localhost, NODE_ENV=development
set -a; . ./.env; set +a
pnpm db:migrate
pnpm --filter @inkwheel/api dev
pnpm --filter @inkwheel/game start
pnpm --filter @inkwheel/realtime start
pnpm --filter @inkwheel/worker start
pnpm --filter @inkwheel/admin start
pnpm dev:client                # http://localhost:5173
pnpm --filter @inkwheel/admin-ui dev
```

For local development you can also add `PUBLIC_URL=http://localhost:5173`, since the default is `https://` plus `PUBLIC_HOST`. `DATABASE_URL` and `VALKEY_URL` work as overrides too.

Checks:

```sh
pnpm typecheck
pnpm test
```

Translations: English text is the default text in the code. Run `python3 apps/client/scripts/build-i18n.py` after changing text. It fails if an Indonesian string is missing.

## Licences

The open-source packages and their licences are listed in `THIRD_PARTY_NOTICES.md`. Regenerate it after changing dependencies:

```sh
pnpm licenses list --prod --json > /tmp/lic.json && python3 scripts/third-party-notices.py /tmp/lic.json
```

The game's 3D models, effects, sounds and music are made in code. The in-game Credits page lists the fonts, icons and word lists.

Inkwheel is made by Yudi Iswandi. Contact: support@inkwheel.yudi.page, privacy@inkwheel.yudi.page.
