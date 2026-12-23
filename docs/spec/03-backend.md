
# Inkwheel: Backend and systems spec

2026-12-21 · @Flix

This spec defines every server-side system of Inkwheel: services, data, APIs and real-time protocols. Game rules live in the [Game Design Document](https://claude.ai/artifact/KGTBDdpEnYAfiWbrQKvaBe); screens live in the [Client UI spec](https://claude.ai/artifact/ArHeeTSGJvXqdoiDKRqmRd).

## Services and deployment

The backend is five Node.js 26 services sharing one TypeScript monorepo, one PostgreSQL database and one Valkey instance. All of them run in Docker Compose on one Singapore VPS at launch, behind a reverse proxy that terminates TLS for inkwheel.yudi.page.

### Services

| Service | Process | Responsibility | Scales by |
|---|---|---|---|
| `api` | Fastify | Auth, accounts, catalog, shop, inventory, pass, missions, leagues, friends, clans, inbox, reports, config, purchases, webhooks | More replicas behind the proxy |
| `game` | Colyseus 0.18 | Matchmaking, race rooms, Friends rooms, the server sim, bots, results | More processes; rooms are spread across them |
| `realtime` | `ws` WebSocket server | Chat, presence, inbox and badge pushes, sanction and maintenance pushes | More replicas; fan-out through Valkey pub/sub |
| `worker` | Node with a job queue (BullMQ on Valkey) | Scheduled jobs, email, web push, account deletion, season rollover, replay checks | More replicas |
| `admin` | Fastify plus a React admin app | Admin panel API and UI (see the Live-ops and admin spec) | One replica, private network only |

### Repository layout

```
inkwheel/
  apps/client      web game (see Client UI spec)
  apps/admin       admin panel UI
  services/api     Fastify HTTP API
  services/game    Colyseus rooms
  services/realtime
  services/worker
  packages/sim     deterministic simulation (shared with client)
  packages/proto   message types and schemas (shared with client)
  packages/db      SQL migrations, query layer (Kysely)
  packages/config  config schema and defaults
  packages/catalog item and track data
  infra/           compose files, proxy config, backups, monitoring
```

### Deployment

| Item | Choice |
|---|---|
| Host | One VPS in Singapore, 8 vCPU, 32 GB RAM, NVMe at launch |
| Reverse proxy | Caddy with automatic HTTPS; routes `/` to static files, `/v1` to `api`, `/game` to `game`, `/rt` to `realtime` |
| Static files | Built client and assets on a CDN with the VPS as origin |
| Database | PostgreSQL 18 in a container with a volume on NVMe |
| Cache and queues | Valkey 9 with append-only persistence |
| Secrets | Environment files readable only by the deploy user; never in the repository |
| Releases | Git tag, CI builds images, deploy script pulls and restarts services one at a time |

A second VPS is added when CPU stays above 60% at peak for a week: `game` and `realtime` move to it, and the first box keeps `api`, `worker` and the data.

## API conventions

Every HTTP endpoint follows the same rules for paths, auth, errors and retries, so the client has one request helper and the server one set of middleware.

- **Base path:** `https://inkwheel.yudi.page/v1/`. A breaking change gets `/v2/` and both run for at least 90 days.
- **Format:** JSON request and response bodies, UTF-8, `camelCase` fields, timestamps as ISO 8601 UTC strings, money as integer minor units plus an ISO 4217 currency code.
- **Auth:** `Authorization: Bearer <session token>` on every call except `/v1/boot` (works with or without a session), `/v1/auth/*`, webhooks and `/v1/legal/*`.
- **Client version:** every request sends `X-Client-Version`; the server answers `426` with `CLIENT_OUTDATED` when it is below the minimum in config.
- **Idempotency:** every request that spends or grants (purchases, claims, shop buys, rerolls, name changes) carries `Idempotency-Key` (a UUID made by the client). The server stores the key with the response for 24 hours and returns the stored response on a repeat.
- **Errors:** status code plus a body `{ "error": { "code": "NOT_ENOUGH_GEMS", "message": "...", "details": {} } }`. Codes are the ones in the Client UI spec’s copy catalog; `message` is for logs only.
- **Pagination:** cursor based: `?limit=50&cursor=<opaque>`, response `{ items, nextCursor }`. Maximum limit 100.
- **Validation:** every body and query is checked against a schema from `packages/proto` (TypeBox), and unknown fields are rejected.

### Rate limits

Limits are counted in Valkey per player (or per IP for unauthenticated calls) with a sliding window.

| Group | Limit |
|---|---|
| Auth (`/v1/auth/*`) | 10 per minute per IP |
| Reads | 120 per minute per player |
| Writes that spend or grant | 30 per minute per player |
| Reports | 10 per hour per player |
| Friend requests | 30 per hour per player |
| Clan create | 3 per day per player |
| Name checks | 30 per minute per player |

A request over the limit gets `429` with `Retry-After`.

## Identity and sessions

Auth runs on Better Auth inside `api`. Game data hangs off a separate `players` row, so linking a sign-in only re-points the player to a new auth user and never copies game data.

### Guests

- On first launch the client calls `POST /v1/auth/guest`. Better Auth’s anonymous plugin creates an anonymous user, and the API creates a `players` row with a generated display name.
- The session token is stored in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie on inkwheel.yudi.page, plus a copy in IndexedDB so portal iframes that block third-party cookies still work.
- Clearing browser data loses a guest account; the account link prompt says so.

### Linking a sign-in

- Providers: Google, Apple, Discord through Better Auth’s social sign-in.
- A guest who signs in with a provider triggers the anonymous plugin’s `onLinkAccount(anonymousUser, newUser)` callback, which per Better Auth’s docs gives both users and deletes the anonymous one afterwards by default ([Better Auth anonymous plugin](https://better-auth.com/docs/plugins/anonymous.md)). Inkwheel’s callback runs one transaction:
  - If `newUser` has no player, set `players.auth_user_id = newUser.id` on the guest’s player.
  - If `newUser` already has a player (the same person on a second device), keep that player. The guest player is marked `orphaned` and kept for 30 days, and the client shows “This sign-in already has progress. Switched to it.” Guests cannot buy, so nothing paid is ever orphaned.
- A linked account can add a second or third provider in Settings and remove one as long as one stays.
- Email addresses from providers are stored only if the provider marks them verified.

### Sessions

| Rule | Value |
|---|---|
| Session lifetime | 60 days, extended on use |
| Active game sessions per account | 1. A new sign-in ends the older session with a `session.replaced` push |
| Token rotation | On every refresh, every 24 hours |
| Revocation | Sign out, ban, account deletion, or admin action revokes all sessions |
| Game room auth | Colyseus `onAuth` checks the same session token |

### Player status fields

Every player carries the fields below, read on boot and on every gated action.

| Field | Values | Used for |
|---|---|---|
| `ageBand` | `unknown`, `under13`, `13to15`, `16to17`, `adult` | Consent, spending limits, ads, email |
| `consentStatus` | `not_needed`, `pending`, `granted`, `denied`, `revoked` | Chat, purchases and data uses for under-13 players |
| `country` | ISO 3166-1 alpha-2 | Regional chat, prices, privacy rules |
| `sanctions` | Active sanctions list | Gating |
| `deletionScheduledAt` | Date or null | Deletion grace period |

The age check and the parental consent flow through Kids Web Services are specified in the Privacy and compliance spec.

## Data model

PostgreSQL holds everything that must survive; Valkey holds what is live or derived and can be rebuilt. Better Auth owns its own tables (`user`, `session`, `account`, `verification`); every game table references `players.id`.

### PostgreSQL tables

```
-- players and identity
create table players (
  id uuid primary key default gen_random_uuid(),
  auth_user_id text unique references "user"(id),
  display_name text not null,
  name_lower text unique not null,
  name_changes int not null default 0,
  friend_code char(8) unique not null,
  country char(2) not null,
  country_changed_at timestamptz,
  language text not null default 'en',
  age_band text not null default 'unknown',
  consent_status text not null default 'not_needed',
  kws_parent_ref text,               -- Kids Web Services reference, no parent PII
  level int not null default 1,
  xp bigint not null default 0,
  prestige int not null default 0,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  status text not null default 'active', -- active, orphaned, deletion_pending, deleted
  deletion_scheduled_at timestamptz
);

create table player_settings (
  player_id uuid primary key references players(id),
  chat_regional boolean not null default true,
  chat_global boolean not null default true,
  dm_policy text not null default 'friends',   -- friends, nobody
  push_kinds text[] not null default '{}',
  email_optins text[] not null default '{}',
  quiet_start smallint not null default 22, quiet_end smallint not null default 8,
  time_zone text not null default 'Asia/Jakarta',
  ads_personalised boolean not null default false
);

-- economy
create table wallets (
  player_id uuid primary key references players(id),
  coins bigint not null default 0 check (coins >= 0),
  gems bigint not null default 0 check (gems >= 0),
  event_tickets jsonb not null default '{}'
);
create table ledger (               -- append-only, every currency change
  id bigserial primary key,
  player_id uuid not null references players(id),
  currency text not null, delta bigint not null, balance_after bigint not null,
  reason text not null,             -- race_reward, shop_buy, iap, mission, admin_grant, ...
  ref text,                         -- race id, order id, mission id
  idempotency_key text unique,
  created_at timestamptz not null default now()
);
create table inventory (
  player_id uuid references players(id), item_id text not null,
  source text not null, acquired_at timestamptz not null default now(),
  primary key (player_id, item_id)
);
create table loadouts (
  player_id uuid primary key references players(id),
  rider text, vehicle text, ink text, trail text, burst text,
  emotes text[4], pose text, frame text, banner text
);
create table orders (
  id uuid primary key, player_id uuid not null references players(id),
  product_id text not null, provider text not null,    -- stripe, xsolla_crazygames, ...
  provider_ref text unique, amount_minor int not null, currency char(3) not null,
  status text not null,             -- created, paid, granted, refunded, failed
  created_at timestamptz not null default now(), granted_at timestamptz
);
create table spend_limits (player_id uuid primary key references players(id),
  month char(7) not null, spent_usd_minor int not null default 0);

-- progression
create table missions (player_id uuid references players(id), slot text, template_id text,
  progress int not null default 0, target int not null, claimed boolean not null default false,
  period_start date not null, primary key (player_id, slot, period_start));
create table pass_progress (player_id uuid references players(id), season_id int,
  pass_xp int not null default 0, gold boolean not null default false,
  claimed_free int[] not null default '{}', claimed_gold int[] not null default '{}',
  primary key (player_id, season_id));
create table ratings (player_id uuid references players(id), family text,
  rating real not null default 1500, rd real not null default 350, vol real not null default 0.06,
  primary key (player_id, family));
create table league_state (player_id uuid references players(id), season_id int,
  league text not null default 'bronze', division smallint not null default 3,
  lp int not null default 0, peak text not null default 'bronze', protect_races smallint not null default 0,
  primary key (player_id, season_id));
create table tour_stars (player_id uuid references players(id), track_id text,
  stars smallint not null, best_ms int, primary key (player_id, track_id));

-- races
create table races (id uuid primary key, mode text not null, track_id text not null,
  season_id int, started_at timestamptz, ended_at timestamptz, config_version int not null);
create table race_entries (race_id uuid references races(id), slot smallint,
  player_id uuid references players(id),           -- null for bots
  bot_tier text, place smallint, finish_ms int, left_race boolean not null default false,
  away_ms int not null default 0, lp_delta int, primary key (race_id, slot));
create table race_inputs (race_id uuid, player_id uuid, inputs bytea not null,  -- compressed input log
  primary key (race_id, player_id));

-- social
create table friendships (a uuid references players(id), b uuid references players(id),
  since timestamptz not null default now(), primary key (a, b), check (a < b));
create table friend_requests (from_id uuid, to_id uuid, created_at timestamptz default now(),
  primary key (from_id, to_id));
create table blocks (blocker uuid, blocked uuid, created_at timestamptz default now(),
  primary key (blocker, blocked));
create table clans (id uuid primary key, name text not null, name_lower text unique not null,
  tag text not null, description text not null default '', emblem jsonb not null,
  join_rule text not null, min_level int not null default 10, level int not null default 1,
  points bigint not null default 0, country char(2), created_at timestamptz default now(),
  status text not null default 'active');
create table clan_members (clan_id uuid references clans(id), player_id uuid unique references players(id),
  role text not null, joined_at timestamptz default now(), weekly_points int not null default 0,
  primary key (clan_id, player_id));

-- chat (DMs and clan history; room chats are never stored)
create table chat_messages (id bigserial primary key, channel text not null,  -- dm:a:b, clan:<id>, region:ID, global
  sender uuid not null, body text not null, kind text not null default 'text', -- text, quick
  created_at timestamptz not null default now(), deleted_by text);
create index on chat_messages (channel, id desc);

-- inbox and notifications
create table inbox (id uuid primary key, player_id uuid not null references players(id),
  type text not null, title_key text not null, body_key text not null, params jsonb not null default '{}',
  rewards jsonb, read_at timestamptz, claimed_at timestamptz, expires_at timestamptz,
  created_at timestamptz not null default now());
create table inbox_broadcasts (id uuid primary key, type text not null, title_key text not null,
  body_key text not null, params jsonb not null default '{}', audience jsonb not null, -- all, country list, min level
  starts_at timestamptz not null, expires_at timestamptz not null, created_by uuid not null);
create table inbox_broadcast_reads (broadcast_id uuid, player_id uuid, read_at timestamptz,
  primary key (broadcast_id, player_id));
create table push_subscriptions (id uuid primary key, player_id uuid references players(id),
  endpoint text unique not null, p256dh text not null, auth text not null, created_at timestamptz default now());

-- moderation
create table consent (player_id uuid primary key references players(id),
  kws_request_ref text, status text not null,        -- pending, granted, denied, revoked, lapsed
  permissions jsonb not null default '{}',            -- online, chat_friends, quick_chat, purchases, push, email
  requested_at timestamptz, decided_at timestamptz, last_resend_at timestamptz);
create table support_tickets (id uuid primary key, player_id uuid references players(id),
  source text not null,                               -- form, email
  from_email text, topic text not null, body text not null, race_id uuid,
  status text not null default 'open', assignee uuid, created_at timestamptz default now(), closed_at timestamptz);
create table support_messages (id bigserial primary key, ticket_id uuid not null references support_tickets(id),
  author text not null, body text not null, created_at timestamptz default now());
create table reports (id uuid primary key, reporter uuid not null, target_type text not null,
  target_id text not null, reason text not null, note text, evidence jsonb not null,
  status text not null default 'open', assignee uuid, created_at timestamptz default now(), resolved_at timestamptz);
create table sanctions (id uuid primary key, player_id uuid not null, kind text not null,
  reason text not null, starts_at timestamptz not null, ends_at timestamptz, issued_by uuid not null,
  report_id uuid, revoked_at timestamptz);
create table appeals (id uuid primary key, sanction_id uuid not null, text text not null,
  status text not null default 'open', decided_by uuid, decided_at timestamptz);

-- config and live ops
create table config_versions (version serial primary key, data jsonb not null,
  author uuid not null, note text, created_at timestamptz default now(), active boolean default false);
create table seasons (id serial primary key, starts_at timestamptz, ends_at timestamptz, theme text, pass jsonb);
create table events_live (id uuid primary key, kind text, starts_at timestamptz, ends_at timestamptz, data jsonb);
create table maintenance (id serial primary key, starts_at timestamptz, ends_at timestamptz, message jsonb, status text);

-- analytics (partitioned by month)
create table analytics_events (player_id uuid, name text, props jsonb, config_version int,
  client_ts timestamptz, server_ts timestamptz default now()) partition by range (server_ts);
```

### Valkey keys

| Key | Type | Content | TTL |
|---|---|---|---|
| `sess:{token}` | hash | player id, device, created | Session lifetime |
| `active:{playerId}` | string | current session id (one per account) | Session lifetime |
| `presence:{playerId}` | hash | state, room id, updated | 90 s, refreshed by heartbeat |
| `mm:{mode}:{region}` | sorted set | open room ids by average rating | None |
| `room:{roomId}` | hash | mode, track, seats, locked, host | Room life plus 1 h |
| `roomcode:{code}` | string | room id | Room life |
| `activerace:{playerId}` | string | race id and room id | Race life plus 10 min |
| `lb:{trackId}:{region}` | sorted set | best times | None |
| `lb:league:{seasonId}:{region}` | sorted set | Master LP for Legend top 500 | Season |
| `chat:{channel}` | stream | last N messages | Capped by length |
| `rl:{group}:{subject}` | counter | rate limit window | Window |
| `idem:{key}` | string | stored response | 24 h |
| `config:active` | string | active config JSON and version | None |
| `badges:{playerId}` | hash | counts per badge | None |

## HTTP API

The table lists every endpoint of `api` at launch. Request and response types live in `packages/proto` under the same names, so the client and server share them.

| Method and path | Purpose | Notes |
|---|---|---|
| `GET /v1/boot` | Min client version, maintenance, sanctions, flags, config version, active race | No session needed; always called first |
| `POST /v1/auth/guest` | Create guest and player | Rate limited per IP |
| `GET /v1/auth/sign-in/:provider` | Start Google, Apple or Discord sign-in | Better Auth route |
| `POST /v1/auth/sign-out` | End session |  |
| `GET /v1/me` | Player, wallet, loadout, level, status fields |  |
| `PATCH /v1/me/settings` | Update settings |  |
| `POST /v1/me/name` | Change display name | Idempotent; checks length, characters, banned words, taken |
| `GET /v1/names/check?name=` | Live name check |  |
| `POST /v1/me/country` | Change country | Once every 30 days |
| `POST /v1/me/age` | Submit birth month and year | Starts consent when under 13 |
| `GET /v1/me/consent` | Consent status |  |
| `POST /v1/me/delete` | Schedule account deletion (mode scheduled, or now to delete within 72 hours) |  |
| `POST /v1/me/delete/cancel` | Cancel during the 30 days |  |
| `POST /v1/me/export` | Request a data export | Email link when ready |
| `GET /v1/config` | Active config for clients | ETag cached |
| `GET /v1/catalog` | Items, prices, sets | ETag cached |
| `GET /v1/inventory` | Owned items |  |
| `PUT /v1/loadout` | Equip items | Only owned items |
| `GET /v1/shop` | Daily shop, featured, gem packs with local prices |  |
| `POST /v1/shop/buy` | Buy with coins or gems | Idempotent |
| `POST /v1/orders` | Create a real-money order, returns checkout URL or portal payload | Idempotent; checks guest, consent, spend limit |
| `GET /v1/orders/:id` | Order status | Client polls only if the realtime push is missed |
| `POST /v1/webhooks/stripe` | Stripe events | Signature verified |
| `POST /v1/webhooks/xsolla` | Portal payment events | Signature verified |
| `POST /v1/ads/reward/start` | Get a reward token before an ad |  |
| `POST /v1/ads/reward/complete` | Redeem token after the ad’s completed callback | One use; daily cap |
| `GET /v1/missions` | Daily and weekly missions |  |
| `POST /v1/missions/:id/claim` | Claim | Idempotent |
| `POST /v1/missions/:id/reroll` | Reroll | Idempotent |
| `GET /v1/pass` | Season pass state |  |
| `POST /v1/pass/claim` | Claim tiers (one or all) | Idempotent |
| `POST /v1/pass/skip` | Buy tier skips | Idempotent; weekly cap |
| `GET /v1/leagues/me` and `/v1/leagues/leaderboard` | League state, top 100 |  |
| `GET /v1/tour` | World Tour stars and best times |  |
| `GET /v1/leaderboards/tracks/:trackId` | Region and friends best times |  |
| `GET /v1/races/:id` | Result for a race the player was in | Used after rejoin |
| `GET /v1/session/active-race` | Running race for this player, if any | Reconnect |
| `GET /v1/friends`, `POST /v1/friends/requests`, `POST /v1/friends/requests/:id/accept` or `/decline`, `DELETE /v1/friends/:playerId` | Friends |  |
| `POST /v1/blocks`, `DELETE /v1/blocks/:playerId`, `GET /v1/blocks` | Blocks |  |
| `POST /v1/parties`, `POST /v1/parties/:id/invite`, `POST /v1/parties/:id/join`, `POST /v1/parties/:id/leave` | Parties |  |
| `GET /v1/players/:id` | Public profile | Hidden fields for blocked players |
| `GET /v1/players/search?q=` | Find by name or friend code |  |
| `GET /v1/clans/search`, `POST /v1/clans`, `GET /v1/clans/:id`, `PATCH /v1/clans/:id` | Clans | Banned-word check on name and description |
| `POST /v1/clans/:id/join`, `/leave`, `/requests/:playerId/accept`, `/members/:playerId/role`, `/members/:playerId/kick` | Clan membership | Role checks |
| `GET /v1/chat/:channel?before=` | Chat history | DMs, clan, regional, global |
| `GET /v1/inbox`, `POST /v1/inbox/:id/read`, `POST /v1/inbox/:id/claim`, `POST /v1/inbox/claim-all` | Inbox | Idempotent claims |
| `POST /v1/push/subscribe`, `DELETE /v1/push/subscribe` | Web push subscriptions |  |
| `GET /v1/email/unsubscribe?token=` | One-click unsubscribe | Signed token, no session |
| `POST /v1/reports` | Report a player, message, clan or room | Captures evidence server-side |
| `GET /v1/sanctions/me`, `POST /v1/appeals` | Sanctions and appeals |  |
| `POST /v1/analytics/batch` | Analytics events | Up to 200 events |
| `GET /v1/legal/:doc` | Privacy policy, terms, credits | Public |

| Method and path | Purpose | Notes |
|---|---|---|
| `POST /v1/me/consent/request` | Send the parent email to Kids Web Services | Once a day per player; the email is passed through, not stored |
| `POST /v1/webhooks/kws` | Consent granted, denied or revoked, with permissions | Signature verified; updates `consent` and `players.consent_status`, then pushes the change |
| `POST /v1/support/tickets` | Contact support form | 3 per day per player |
| `GET /v1/support/tickets` | Player’s own tickets and replies |  |
| `POST /v1/webhooks/support-email` | Inbound mail to support@inkwheel.yudi.page | From the mail provider’s inbound route; becomes a ticket |

### Gating rules applied by every endpoint

- **Region:** `/v1/boot`, `POST /v1/auth/guest` and sign-ins refuse countries on the blocked list in config (the EEA and the UK) with `REGION_BLOCKED`.
- **Consent:** for players under 18, multiplayer queues, friends, clans, chat, real-money orders, push subscribe and email opt-ins require `consent.status = granted` and the matching permission; otherwise `CONSENT_PENDING` or the matching `*_PARENT_OFF` code.
- **Age band:** player search by name skips players under 16; friend requests to players under 16 are accepted only by friend code.

## Room lifecycle and matchmaking

Every race happens in a Colyseus room that walks through the same phases. Matchmade rooms close after one race; Friends rooms return to their lobby and can race again.

The locked phase is the line between free leaving and the Ranked leave penalty: before it, leaving costs nothing in any mode.

### Room types

| Room | Created by | Seats | Track chosen by | After results |
|---|---|---|---|---|
| `quick` | Matchmaker | 8 | Server (worlds all seats unlocked, avoiding recent tracks) | Close |
| `ranked` | Matchmaker | 8 | Server, from the season’s 15-track pool | Close |
| `event` | Matchmaker | 8 | The event’s track | Close |
| `tour` | Client request | 1 player plus 7 bots | Player | Close |
| `friends` | Player (host) | 8 | Host | Lobby |

### Matchmaking

- `joinOrCreate(mode, { region, partyId? })` puts the party or player into the `mm:{mode}:{region}` pool.
- The matchmaker picks the open room whose average rating is closest, within the current window (plus or minus 100, widening by 100 every 2 s), that has enough free seats for the whole party, that holds no player blocked by or blocking the joiner, and whose players all have the joiner’s worlds unlocked (for Quick Race, the track is picked at lock time, so this only bounds the pool).
- No match: create a room and start its fill timer (8 s, Ranked 15 s, from config).
- Lock: when the room has 8 seats or the timer ends, the room fills empty seats with bots, picks the track, writes `activerace:{playerId}` for every player and moves to Intro.

### Friends rooms

- **Code:** 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, generated at random and checked for uniqueness in `roomcode:{code}`; the room holds it until it closes.
- **Join by code or link:** `/r/CODE` resolves to the room id; refused with `ROOM_FULL`, `ROOM_LOCKED`, `ROOM_KICKED` (kicked within 10 minutes) or `ROOM_NOT_FOUND`.
- **Host migration:** when the host leaves or stays disconnected for 30 s in the lobby, host passes to the seat with the earliest join time. During a race the host role is not needed and passes at results.
- **Idle close:** a lobby with no race started for 30 minutes, or with no players, closes.
- **Start:** the host taps Start; empty seats get bots if bot fill is on, then the room locks.

### Leave and reconnect rules

| Event | Server action |
|---|---|
| Leave before lock | Seat freed; no record |
| `race.leave` after lock | Seat controller becomes `bot`; `left_race = true`; non-Ranked rewards withheld |
| Socket drop after lock | Controller becomes `bot`; seat kept for the player; no time limit to come back while the race runs |
| Rejoin during the race | `onAuth` matches the seat by player id; controller returns to `player` at the next tick |
| Still away when the race ends | Ranked: `left_race = true`, leave penalty. Other modes: rewards paid for the bot’s placement |
| Rejoin after the race | `activerace` is gone; `GET /v1/races/:id` gives the results |
| Signed in on another device mid-race | The old connection is closed with `session.replaced`; the new one may rejoin the seat |

Colyseus’s `allowReconnection` is not used with a timeout; instead the seat is kept for the whole race and the client rejoins with a fresh `joinById` that the room authorises by player id.

## Race server

Each race room runs one Rapier 2D world per racer at a fixed 60 Hz inside the `game` process, applies wheel inputs, runs bots, and writes the only result that counts.

### Tick loop

- Every 16.67 ms (accumulator based, never `setInterval` drift): drain the input queue, apply each wheel at its stamped tick if it is no more than 15 ticks (250 ms) old, otherwise at the current tick and send `race.resync` to that client.
- Step every racer’s world once.
- Check checkpoints, falls (respawn after 90 ticks) and finish lines.
- Every 6 ticks (10 Hz): broadcast a snapshot.
- Every 60 ticks: send each client its own state hash.
- Run bot brains every 6 ticks; a bot’s chosen wheel is queued with its tier’s reaction delay.

One race of 8 racers costs about 0.15 ms of CPU per tick in the target budget; a `game` process holds up to 60 concurrent races on one core, and the load test in milestone M11 must confirm it.

### Takeover by bot

- When a seat’s connection drops or the tab has been hidden for 5 seconds, the seat’s controller switches from `player` to `bot` at the next tick, using the bot tier closest to the player’s rating. The switch is logged with its tick for the result’s `away_ms`.
- On rejoin, the controller switches back at the next tick and the client receives a full state for its own racer.

### Results

When the wrap-up ends the room:

- Writes `races` and `race_entries` (place, finish time or distance, `left_race`, `away_ms`) and the compressed input logs.
- Computes rewards with the active config: XP, coins, pass XP, mission progress, clan points, World Tour stars, best times.
- Ranked: computes LP with the leave rule (8th place -18 plus -10, or -10 in Bronze) for any seat with `left_race = true`, updates `league_state`, and checks promotion protection.
- Updates Glicko-2 ratings; results against bots weigh 0.5.
- Commits all player changes in one transaction per player with `idempotency_key = race:{raceId}:{playerId}`, so a crash and retry never pays twice.
- Pushes `race.results` to the room and `badges` and `wallet` updates through `realtime`.

A seat counts as `left_race` if the player tapped Leave, or if the controller was `bot` at the moment the race ended (Ranked only uses this flag for LP).

### Input validation

The room rejects and counts as a strike any wheel with more than 32 points, a point outside the pad’s normalised bounds, a stroke shorter than 15% of the pad diagonal, a swap within 15 ticks of the last one, or a tick more than 15 ticks ahead of the server. Five strikes in one race flags the account for review (see the Live-ops and admin spec).

### Bots

- Bot brains live in `packages/sim` so World Tour can also run offline-capable on the client for practice; only server-run bots count anywhere.
- A bot reads the next 30 m of the track’s obstacle list, picks a wheel from the 40-wheel library by a weighted table per obstacle type, then applies its tier’s delay, wrong-shape chance and shape noise from config.
- Bot names come from a 2,000-name generated list; bot cosmetics are drawn from free catalog items.

## Realtime protocol

The client holds two connections: a Colyseus connection to the room it is in, and one long-lived WebSocket to `realtime` for everything else. Every message is a JSON envelope `{ "t": type, "d": data }`; race inputs and snapshots use a compact binary encoding.

### Room messages (Colyseus)

| Direction | Type | Data | When |
|---|---|---|---|
| Client to room | `room.ready` | none | Client loaded the track |
| Client to room | `race.wheel` | `{ tick, points: Int16[] }` (x, y pairs on the 1/256 m grid) | Each new wheel |
| Client to room | `race.emote` | `{ emoteId }` | Max 1 per 3 s |
| Client to room | `race.leave` | none | Leave confirmed |
| Client to room | `room.chat` | `{ body?, quickId? }` | Pre-race, post-race and Friends room only |
| Client to room | `room.host.*` | `track`, `botFill`, `botTier`, `lock`, `kick`, `start` | Host only |
| Room to client | `room.state` | seats (player or bot, name, cosmetics, AI flag, connected), phase, track, timers, host | On join and on change (Colyseus state sync) |
| Room to client | `race.snapshot` | per racer `{ x, y, angle, wheelId, checkpoint, controller }` (binary, about 20 bytes per racer) | 10 Hz |
| Room to client | `race.wheelShape` | `{ wheelId, points }` | Once per new shape |
| Room to client | `race.hash` | `{ tick, hash }` | Every 60 ticks |
| Room to client | `race.resync` | `{ tick, state }` | On mismatch or late input |
| Room to client | `race.finish` | `{ seat, place, ms }` | Each finisher |
| Room to client | `race.results` | full results and this player’s rewards | Room end |
| Room to client | `room.chat` | `{ from, body?, quickId?, ts }` | Chat |
| Room to client | `room.kicked`, `room.closed`, `room.hostChanged` | reason or new host | Lifecycle |

### Realtime socket

Connects to `wss://inkwheel.yudi.page/rt` with the session token; heartbeat every 30 s; presence expires after 90 s without one.

| Direction | Type | Data |
|---|---|---|
| Client to server | `chat.send` | `{ channel, body?, quickId?, clientMsgId }` |
| Client to server | `chat.subscribe`, `chat.unsubscribe` | `{ channel }` |
| Client to server | `presence.set` | `{ state }` (menu, queue, race, room) |
| Client to server | `ping` | none |
| Server to client | `chat.message` | `{ id, channel, from, body?, quickId?, ts }` |
| Server to client | `chat.deleted` | `{ id, channel }` (moderator removal) |
| Server to client | `presence.update` | `{ playerId, state, roomId? }` (friends only) |
| Server to client | `inbox.new` | inbox row summary |
| Server to client | `badges` | `{ inbox, social, pass, missions, shop }` |
| Server to client | `wallet` | `{ coins, gems, eventTickets }` |
| Server to client | `order.granted`, `order.failed` | order id and items |
| Server to client | `invite.room` | `{ from, roomCode, expiresAt }` |
| Server to client | `sanction` | sanction summary (P0 pop-up) |
| Server to client | `maintenance` | `{ startsAt, endsAt, message }` |
| Server to client | `session.replaced` | none; socket then closes |
| Server to client | `config.changed` | `{ version }`; client refetches `/v1/config` |

Fan-out between `realtime` replicas runs on Valkey pub/sub channels named `rt:player:{id}`, `rt:chat:{channel}` and `rt:broadcast`.

## Social systems

Friends, parties, blocks, presence and clans all live in `api` with live updates through `realtime`. A block always wins over every other social rule.

### Friends

- A request goes from A to B; B accepts or declines. A request older than 7 days expires (an inbox row and its pending request are removed together).
- Maximum 200 friends; maximum 50 pending outgoing requests.
- Friendship is stored once with `a < b`.
- Friend code: 8 characters from the same alphabet as room codes, unique, never changes.
- A blocked player cannot send a request, and blocking removes an existing friendship.

### Parties

- 2 to 4 players, all friends of the leader. Stored in Valkey (`party:{id}` hash, 2 hour idle expiry).
- The leader queues; matchmaking treats the party as one unit that needs that many seats and uses the party’s highest rating.
- Ranked parties are limited to 2 players whose leagues are at most one league apart, so ranked rooms stay fair.
- If the leader leaves, the longest-present member becomes leader.

### Presence

- States: `offline`, `menu`, `queue`, `race`, `room`. Only friends see a player’s presence.
- Stored in `presence:{playerId}` with a 90 s expiry; the realtime socket’s heartbeat refreshes it.
- On change, `realtime` pushes `presence.update` to online friends.

### Blocks

A block hides the blocked player’s chat messages, emotes and requests from the blocker, removes friendship and party links, prevents both from sharing a Friends room or party, and lets matchmaking keep them out of the same room where the pool allows. Matchmaking never delays a race to honour a block.

### Clans

| Rule | Value |
|---|---|
| Name | 3 to 20 characters, unique, banned-word check |
| Tag | 2 to 4 letters or digits, shown as [TAG] |
| Description | Up to 200 characters, banned-word check |
| Roles | leader (1), officer (up to 2), member |
| Leader leaves | Leadership passes to an officer by longest membership, then to the longest member |
| Inactive leader | 14 days without a session lets an officer claim leadership |
| Join rules | `open`, `request`, `invite` |
| Weekly reset | Monday 00:00 UTC: weekly points paid into clan rewards, then reset |
| Clan leagues | 20 clans per group by clan level; top 3 promote, bottom 3 relegate, weekly |
| Clan race night | Officer opens a Friends room flagged `clan`; results add to a clan leaderboard |

## Chat service

Chat for DMs, clans, regional and global channels runs in `realtime`; chat inside rooms runs in the room itself. There is no automatic word filter on messages, so the service’s job is delivery, limits, history and evidence for human moderators.

### Channels

| Channel id | Members | Stored | History length served |
|---|---|---|---|
| `dm:{a}:{b}` (a < b) | Two friends | PostgreSQL `chat_messages` | Last 200 |
| `clan:{clanId}` | Clan members | PostgreSQL | Last 500 |
| `region:{CC}` | Players with that country | PostgreSQL, plus a Valkey stream of the last 100 | Last 100 |
| `global` | All players | PostgreSQL, plus a Valkey stream of the last 100 | Last 100 |
| Room chat | Room seats | Not stored after the room closes; kept in memory with the room and copied into a report if someone reports it | Room lifetime |

### Send path

- Client sends `chat.send` with a `clientMsgId`.
- Server checks: session, consent permissions for players under 18, age band (players under 16 may send only quick-chat outside friend DMs, refused with CHAT_QUICK_ONLY), channel membership, chat mute sanction, DM policy (`friends` or `nobody`) and blocks, length (1 to 200 characters after trimming), rate limit (1 message per 2 s per player; 5 per 10 s per channel for global).
- Quick-chat sends only `quickId`; the server stores the id and each reader’s client renders the phrase in their language.
- The message is stored, then published on `rt:chat:{channel}`; replicas deliver to subscribers who have not blocked the sender.
- The sender receives the stored message back with its server id, matched by `clientMsgId`.

### Retention

DM, clan, regional and global messages are kept for 90 days and then deleted by a nightly job. Messages attached to an open report are copied into the report’s evidence and kept with the report (see the Privacy and compliance spec for the retention schedule).

### Moderator tools

Moderators can delete any stored message (it is marked `deleted_by` and removed from every client with `chat.deleted`), view a player’s last 200 messages across channels for a report, and freeze a regional or global channel (slow mode of 1 message per 30 s per player, or read-only) from the admin panel.

## Inbox, web push and email

One notification service in `worker` decides, for each event, which of the three channels it goes to, based on the player’s settings, age band, quiet hours and daily caps.

### Routing

| Event | Inbox | Push | Email |
|---|---|---|---|
| Season or league rewards ready | Yes | If opted in | No |
| Purchase granted | Receipt row | No | Always, to verified email |
| Room invite from a friend | If not online | If opted in and not online | No |
| Clan race night starting | No | If opted in | No |
| Daily missions refreshed | No | If opted in, once a day | No |
| Season ends in 24 hours | Yes | If opted in | Opt-in only |
| Sanction or warning | Yes | No | No |
| Maintenance scheduled | Yes | No | No |
| Account deletion scheduled, cancelled, completed | Yes | No | Always, to verified email |
| Data export ready | Yes | No | Always, to verified email |
| Weekly progress summary | No | No | Opt-in only |

Players under 18 receive no marketing email, and players under 13 no push about offers, whatever their settings.

### Inbox service

- Rows are written by any service through one function `inbox.send(playerId, type, titleKey, bodyKey, params, rewards?, expiresAt?)`, which also bumps `badges` and pushes `inbox.new`.
- Claims run in a transaction that grants the rewards through the economy service with `idempotency_key = inbox:{id}`.
- A nightly job deletes expired rows and trims each player to 100 rows, never deleting unclaimed rewards.
- Broadcast messages (announcements) are stored once in `inbox_broadcasts` and shown to every player who was active when sent, so a broadcast to everyone is one row, not millions.

### Web push

- Standard Web Push with VAPID keys, sent by the `web-push` library from `worker`.
- Subscriptions are saved per device; a `404` or `410` from the push service deletes the subscription.
- Daily cap 2 per player, quiet hours from player settings (default 22:00 to 08:00 in their time zone); pushes due in quiet hours are dropped, not delayed.
- Payload: `{ title, body, url, tag }`, with `tag` so a newer push of the same kind replaces the older one.
- The service worker opens `url` (a route of the game) on tap.

### Email

- Sent through Amazon SES in the Singapore region from `noreply@inkwheel.yudi.page`, with SPF, DKIM and DMARC records on the domain.
- Templates in English and Indonesian, built with MJML, plain-text version included.
- Marketing emails carry a `List-Unsubscribe` header and a one-click unsubscribe link with a signed token.
- Bounces and complaints come back by SES notifications; a hard bounce or complaint stops all non-required email to that address.

## Economy, inventory and purchases

Every change to a balance or an item goes through one economy module that writes the wallet, the ledger and the inventory in a single transaction with an idempotency key. No other code touches `wallets` or `inventory` directly.

### Grant and spend

```
interface EconomyChange {
  playerId: string;
  idempotencyKey: string;          // e.g. race:{raceId}:{playerId}, order:{orderId}
  reason: LedgerReason;
  ref?: string;
  currency?: { coins?: number; gems?: number; eventTickets?: Record<string, number> };
  items?: { itemId: string; source: ItemSource }[];
}
// economy.apply(change): one transaction; on a repeated key returns the first result
```

- Duplicate items in a grant are converted to coins at the duplicate rate in config, inside the same transaction.
- A spend that would make a balance negative fails with `NOT_ENOUGH_COINS` or `NOT_ENOUGH_GEMS`; the database `check` constraint is the last guard.

### Real-money purchases

- `POST /v1/orders` checks: linked account (not guest), consent granted for under-13 players, monthly spend limit for under-18 players, product enabled in config for this country and platform. It creates an `orders` row with status `created`.
- Own site: the API creates a Stripe Checkout Session with the order id in metadata and returns its URL. Portal: the API returns the portal SDK payload.
- The client opens checkout and waits for `order.granted` on the realtime socket.
- The webhook (`checkout.session.completed` for Stripe, the portal’s payment event) is verified, marks the order `paid`, and calls `economy.apply` with `order:{orderId}`, then marks it `granted` and sends the receipt (inbox and email).
- Refunds and chargebacks from webhooks mark the order `refunded`, remove the gems if still unspent, and otherwise set the wallet’s gems to 0 and add a `chargeback` flag for review.

### Spend limits

Under-18 players have a monthly limit from config (default 50 USD), counted in `spend_limits` at the USD value of each order at purchase time. A purchase that would pass the limit is refused with `PURCHASE_LIMIT` before checkout opens.

### Rewarded ads

- Client asks `POST /v1/ads/reward/start` with the placement; the server checks the daily cap and returns a one-time token valid for 5 minutes.
- The client shows the ad. When the ad provider’s completed-view callback fires in the client, the client sends `POST /v1/ads/reward/complete` with the token.
- The server grants the placement’s reward once per token.

Google’s Ad Placement API reports completion only to the page, not to a server, so the token, the 5-minute window and the daily cap of 10 are what limit abuse.

### Shop rotation

The daily shop rotates at 00:00 UTC: 6 items picked per player by a seeded random draw from the catalog’s daily pool, weighted by rarity and excluding owned items. The seed is `hash(playerId, date)`, so the shop is stable for the day and needs no storage.

## Progression jobs

Time-based progression runs as scheduled jobs in `worker`; every job is safe to re-run, and a missed run catches up on the next start.

| Job | Schedule | What it does |
|---|---|---|
| Daily missions | Lazy, on the player’s first request after their local 00:00 | Draws 3 templates from the pool (seeded by player and date), skipping templates the player cannot do yet |
| Weekly missions | Lazy, after Monday 00:00 local | Draws 7 templates |
| Weekly clan reset | Monday 00:00 UTC | Pays clan goal tiers to members’ inboxes, runs clan league promotion and relegation, resets weekly points |
| Daily shop | Computed per request | See Shop rotation |
| Season rollover | At the season’s `ends_at` | Freezes Ranked for 10 minutes, pays league rewards by peak to inboxes, applies resets from the GDD’s league table, closes the pass (unclaimed rewards go to the inbox for 30 days), opens the next season |
| Legend table | Every 5 minutes | Rebuilds the regional top 500 Master players |
| Event start and end | At the event’s times | Opens or closes event tracks and shop, expires tickets 7 days after the end |
| Chat retention | Daily 03:00 UTC | Deletes chat messages older than 90 days unless held by a report |
| Inbox cleanup | Daily 03:30 UTC | Deletes expired rows, trims to 100 |
| Orphaned guests | Daily 04:00 UTC | Deletes guest players orphaned more than 30 days ago, and guests with no session for 180 days |
| Account deletion | Hourly | Runs deletions whose 30-day window has ended (see Moderation and deletion) |
| Replay audit | Continuous queue | Re-simulates 1% of races and all flagged races; a mismatch flags the race for review |
| Analytics partitions | Monthly | Creates next month’s partition, drops partitions older than 13 months |
| Backups | See Operations |  |

Schedules use BullMQ repeatable jobs with one lock per job name in Valkey, so two workers never run the same job at once.

## Config service and experiments

All tunable values live in one versioned JSON document validated by a schema in `packages/config`. A new version is written by the admin panel, checked, and activated; every service picks it up within 5 seconds without a restart.

### Lifecycle

- An admin edits a draft in the admin panel. The schema check runs on every save.
- Activate: the draft becomes a new `config_versions` row with `active = true` (the old one is set false in the same transaction), is written to `config:active` in Valkey, and `config.changed` is published.
- Services reload from Valkey; clients refetch `/v1/config` on the push or at the next boot.
- Rollback activates any earlier version the same way.
- Races and orders record the config version they started with and finish under it.

### Top-level keys

| Key | Holds |
|---|---|
| `client` | Minimum client version, feature flags |
| `race` | Fill windows, wrap-up time, swap cooldown, respawn delay, leave penalty |
| `bots` | Tier table (delays, wrong-shape chance, noise), new-player bot plan |
| `matchmaking` | Rating windows and widening, region list |
| `rewards` | XP table, coin table, pass XP, clan points, duplicate refund rate |
| `levels` | XP curve, unlock levels, level rewards |
| `missions` | Template pool, rewards, reroll costs |
| `pass` | Tiers, XP per tier, skip price and cap |
| `leagues` | LP table, reset table, protection, rewards |
| `economy` | Prices by rarity, chest odds, shop pool weights |
| `monetization` | The ads, IAP, no-ads and offers block from the GDD, per platform and per country |
| `prices` | IAP products and country price table |
| `limits` | Spend limits by age band, rate limits, chat limits |
| `notifications` | Push caps, quiet hour defaults, email kinds |
| `chat` | Channel switches, slow mode defaults, quick-chat preset ids |
| `moderation` | Strike thresholds for review flags |
| `experiments` | Active A/B tests |

### Experiments

An experiment names a config path, two to four variants, a traffic share and an audience (new players only, a country list, a level range). A player’s variant is `hash(experimentId, playerId) mod 100` mapped to the variant shares, so it never changes during the test. The active variant ids are sent with every analytics event. Experiments may change any value except anything that affects race performance, which the schema forbids.

## Moderation enforcement and account deletion

Moderators decide; the backend enforces their decisions everywhere at once and keeps the evidence they need.

### Reports

- `POST /v1/reports` stores the reason and note and captures evidence on the server, never trusting client-sent content: for a message, the stored message and the 20 messages around it in that channel; for a room chat, the room’s in-memory chat; for a race, the race id and input logs; for a profile or clan, a snapshot of its name, description and images.
- Duplicate reports by the same reporter on the same target within 24 hours are merged.
- Reports land in the admin queue as `open`, oldest first (see the Live-ops and admin spec).

### Sanction enforcement

| Sanction | Enforced at |
|---|---|
| Warning | Inbox notice only |
| Chat mute | `realtime` and room chat reject sends with `CHAT_MUTED` |
| Ranked ban | Matchmaking refuses Ranked queues with `RANKED_BANNED` |
| Name reset | Name replaced with a generated one; one free change granted |
| Clan disband | Clan status `disbanded`, members removed, inbox notice to all |
| Temporary ban | Sessions revoked; `/v1/boot` returns the ban; login refused until `ends_at` |
| Permanent ban | Same, with no end; the player’s chat history stays hidden from others |

A new sanction is pushed at once through `sanction` on the realtime socket; a ban also ends any running race seat (a bot finishes it; Ranked counts it as leaving).

### Banned words for names

- Display names, clan names, clan tags and clan descriptions are checked when created or changed. Chat messages are not checked.
- The list is per language (English and Indonesian at launch), kept in the admin panel, and matched after normalising: lower case, accents removed, common character swaps mapped (0 to o, 1 to i, 3 to e, 4 to a, 5 to s, 7 to t, @ to a, $ to s), repeated letters collapsed, and separators removed.
- A match refuses the name with `NAME_BANNED_WORD`. Existing names are not changed by list updates; moderators handle them from reports.

### Account deletion

- `POST /v1/me/delete` sets `status = deletion_pending` and `deletion_scheduled_at = now + 30 days`, revokes other sessions, leaves the clan (passing leadership if needed), cancels pending friend requests, and sends the confirmation by inbox and email.
- Signing in during the 30 days shows the pending dialog; Cancel restores the account fully.
- After 30 days the hourly job: deletes chat messages, friendships, requests, blocks, inbox, push subscriptions, settings, loadout, inventory, wallet, missions, pass progress, ratings, league state, tour stars, analytics events and the Better Auth user; replaces `race_entries.player_id` with null so other players’ results stay intact; keeps `orders` and `ledger` rows with the player id replaced by a one-way hash, because payment records must be kept for tax law (see the Privacy and compliance spec for periods); sets `players.status = deleted` and clears every personal field.
- Data held by an open report or an active ban (to stop ban evasion) is kept only as long as the [Privacy and compliance spec](https://claude.ai/artifact/1BsgznzV28FbjPT2zVksQJ) allows.
- A final confirmation email goes out before the email address itself is erased. With Delete now, step 3 runs within 72 hours instead of after 30 days.

## Operations

One person must be able to run the game, so operations lean on automation: health checks, alerts to a phone, nightly tested backups and one-command deploys.

### Monitoring and alerts

| Signal | Tool | Alert when |
|---|---|---|
| Metrics (CPU, memory, rooms, tick time, queue wait, request latency, error rate) | Prometheus with Grafana | p95 tick time over 8 ms, p95 API latency over 300 ms, 5xx rate over 1% for 5 minutes |
| Logs | Loki, JSON logs with request id and player id | Error spikes |
| Uptime | External HTTP check of `/v1/boot` every minute | 2 failures in a row |
| Payments | Webhook failures, orders stuck in `paid` for over 5 minutes | Any |
| Backups | Backup job result | Any failure |

Alerts go to the operator’s phone through a Telegram bot.

### Backups and recovery

- PostgreSQL: continuous WAL archiving plus a nightly base backup with pgBackRest to object storage in a second region; kept 30 days. Point-in-time recovery to any minute in that window.
- Valkey: append-only file plus hourly snapshots; everything in Valkey can be rebuilt from PostgreSQL except live rooms.
- A restore drill runs monthly into a scratch database and is recorded.
- Targets: data loss under 5 minutes, service back within 2 hours.

### Security

- Only ports 80 and 443 open to the internet; admin panel and databases on a private network reached through WireGuard.
- All secrets (Stripe keys, VAPID private key, SES credentials, Better Auth secret, KWS keys) in environment files readable only by the service user; rotated yearly or on any suspected leak.
- Content Security Policy that allows only the game’s own origin, the CDN, the payment providers and the ad provider.
- Dependencies scanned in CI; critical updates applied within 7 days.
- Admin actions require two-factor sign-in and are written to the audit log.

### Testing

| Level | What | Gate |
|---|---|---|
| Unit | Economy, LP, rewards, banned-word normaliser, config schema | Every commit |
| Determinism | 1,000 recorded races replayed on Node and in headless Chrome, Safari and Firefox, hashes compared | Every commit touching `packages/sim` |
| Integration | API with a real PostgreSQL and Valkey in containers | Every commit |
| End to end | Playwright flows: first race, purchase in Stripe test mode, room code join, reconnect, leave in Ranked, account deletion | Before each release |
| Load | 2,000 simulated racers and 10,000 chat users for 30 minutes | Before launch and before each season |
