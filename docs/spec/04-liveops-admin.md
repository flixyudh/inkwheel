
# Inkwheel: Live-ops and admin spec

2026-12-21 · @Flix

This spec covers the admin panel and how the game is run after launch: moderation, support, seasons, events, config and maintenance. It builds on the [Game Design Document](https://claude.ai/artifact/KGTBDdpEnYAfiWbrQKvaBe) and the [Backend and systems spec](https://claude.ai/artifact/QcAbAqEm4AkGjbeuD87xGn).

## Admin access

The admin panel is a separate web app reached only through the private network. Every staff member has their own account with one role, two-factor sign-in, and every action they take is logged.

### Roles

| Role | Who | Can do |
|---|---|---|
| Owner | The operator | Everything, including managing staff accounts and roles |
| Admin | Trusted senior staff | Everything except managing the Owner account |
| Moderator | Moderation staff | Reports queue, sanctions up to 30-day bans, chat and clan tools, banned-word list |
| Support | Player support staff | Player lookup, compensation up to the support limit, session revoke, export and deletion requests |
| Live-ops | Content and economy staff | Config drafts, seasons, events, shop, catalog, broadcasts, maintenance scheduling |
| Analyst | Read-only staff | Dashboards and read-only player lookup without personal fields |

At launch the Owner, Yudi Iswandi, is the only staff member and holds every role. The rules below that need a second person switch on automatically once a second staff account with that permission exists; until then the panel uses the solo rules stated with each one.

### Permission matrix

| Action | Owner | Admin | Moderator | Support | Live-ops | Analyst |
|---|---|---|---|---|---|---|
| View player (with email, IP, country) | Yes | Yes | Yes | Yes | No | No |
| View player (game data only) | Yes | Yes | Yes | Yes | Yes | Yes |
| Issue warning, mute, Ranked ban, name reset | Yes | Yes | Yes | No | No | No |
| Temporary ban up to 30 days | Yes | Yes | Yes | No | No | No |
| Permanent ban | Yes | Yes | Second approval by Admin | No | No | No |
| Decide appeals | Yes | Yes | Yes, not their own sanctions | No | No | No |
| Grant currency or items | Unlimited | Unlimited | No | Up to 500 gems and 20,000 coins per player per day | No | No |
| Refund an order | Yes | Yes | No | Request only | No | No |
| Activate config | Yes | Yes | No | No | Yes, with a second reviewer | No |
| Start or end maintenance | Yes | Yes | No | No | Yes | No |
| Send broadcast | Yes | Yes | No | No | Yes | No |
| Manage staff | Yes | No | No | No | No | No |
| Export data, run deletion | Yes | Yes | No | Yes | No | No |

### Sign-in

- Staff accounts are separate from player accounts and created only by the Owner.
- Password plus a time-based one-time code (TOTP) or a passkey; sessions expire after 12 hours or 30 minutes of inactivity.
- The panel is served only on the private WireGuard network.

### Audit log

Every write in the admin panel adds a row to `admin_audit` with the staff id, role, action, target, before and after values, reason text (required for every sanction, grant, refund and config change), IP and time. The log is append-only, kept for 3 years, and readable by Owner and Admin.

```
create table staff (id uuid primary key, email text unique not null, name text not null,
  role text not null, totp_secret text, created_at timestamptz default now(), disabled_at timestamptz);
create table admin_audit (id bigserial primary key, staff_id uuid not null, role text not null,
  action text not null, target_type text, target_id text, before jsonb, after jsonb,
  reason text, ip inet, created_at timestamptz not null default now());
```

## Admin panel screens

The panel has 15 screens under a left navigation: the 14 below plus a Support queue for Contact support tickets and support emails (Owner, Admin, Support). Staff see only the screens their role allows.

| Screen | Purpose | Roles |
|---|---|---|
| Dashboard | Players online, races per minute, queue wait, real players per room, revenue today, open reports, active incidents, config version | All |
| Players | Search and the player detail view | Owner, Admin, Moderator, Support, Analyst (limited) |
| Reports | The moderation queue | Owner, Admin, Moderator |
| Appeals | Open appeals | Owner, Admin, Moderator |
| Sanctions | All active sanctions, filters, bulk end | Owner, Admin, Moderator |
| Chat | Live view of regional and global channels, search by player or text, slow mode and freeze | Owner, Admin, Moderator |
| Clans | Clan search, detail, rename, disband | Owner, Admin, Moderator |
| Banned words | Lists per language, test box | Owner, Admin, Moderator |
| Orders | Order search, refund, failed webhooks | Owner, Admin, Support (read) |
| Config | Draft editor with schema checks, diff against active, activate, rollback, experiments | Owner, Admin, Live-ops |
| Content | Catalog items, seasons and pass, events, shop pools, mission templates, quick-chat presets | Owner, Admin, Live-ops |
| Broadcasts | Inbox announcements, push campaigns | Owner, Admin, Live-ops |
| Maintenance | Schedule, start, extend, end | Owner, Admin, Live-ops |
| Staff and audit | Staff accounts and roles; audit log search | Owner (staff), Owner and Admin (audit) |

The panel is a React app with the same component library as the game, using tables with server-side paging, filters saved in the URL, and a reason field on every write.

## Player lookup and support

Players reach support two ways: the in-game Contact support form (Settings, Help), and email to support@inkwheel.yudi.page. Both land as tickets in the Support queue, linked to the player when the form or the sender’s verified email identifies them, and the player detail view gives one place to see and fix an account.

### Search

By player id, display name (current and past), friend code, linked email, order id or provider payment reference, and IP address (Owner, Admin, Moderator only).

### Player detail tabs

| Tab | Shows | Actions |
|---|---|---|
| Summary | Name history, level, country, age band, consent status, created, last seen, linked providers, status, flags | Revoke sessions, reset name, change country |
| Wallet and ledger | Balances and every ledger row with reason and ref | Grant or remove currency (reason required) |
| Inventory | Items with source and date | Grant or remove items |
| Orders | Orders with status and provider refs | Refund (Owner, Admin), resend receipt |
| Races | Last 50 races with place, mode, track, left or away flags, strikes | Open replay, open race detail |
| Progression | Missions, pass, league, ratings, World Tour | Fix progress (reason required) |
| Social | Friends count, clan and role, blocks made and received count | None |
| Chat | Last 200 messages across channels | Delete message |
| Reports | Reports made by and about the player | Open report |
| Sanctions | History and active sanctions | Issue, end early |
| Privacy | Export requests, deletion status, consent records | Start export, schedule or cancel deletion, record a request received by email |

### Support playbook

| Player says | Check | Fix |
|---|---|---|
| I paid but got nothing | Orders tab: status `paid` but not `granted`, or a failed webhook in Orders | Re-run grant from the order (idempotent) |
| I lost my account | Was it a guest? Search by name and friend code | Guests cannot be recovered without the browser; linked accounts sign in again. If the player proves ownership with a provider sign-in, no action is needed |
| Wrong LP after leaving | Races tab: `left_race` and `away_ms` | Explain the leave rule; restore only if the server logs show a server fault |
| My race result is wrong | Open replay | If replay and result differ, restore rewards and file a bug |
| Someone is harassing me | Reports tab | Ask them to use in-game Report and Block; moderators handle it |
| Delete my data, or send me my data | Privacy tab | Follow the Privacy and compliance spec’s request process |

## Reports and moderation workflow

People handle every report. The queue puts the reports that could mean real harm first, so the most serious ones are seen within an hour during staffed hours.

A sanction is never issued without a reason that the player can read, and an appeal gets a fresh review: by a different moderator once there is one, and by the Owner after a 24-hour wait while the Owner moderates alone.

### Queue priority

| Priority | Report reasons and signals | Review target | Alert |
|---|---|---|---|
| Urgent | Sexual content involving a minor, grooming, threats of violence, self-harm, sharing someone’s address or phone number, a reported player under 13 receiving personal questions | Within 1 hour during staffed hours; first item when staffed hours begin if it arrived outside them | Top of the queue with a red badge on the Dashboard; no phone alert |
| High | Hate, harassment, sexual content, 3 or more reports on one player in 24 hours | Within 1 working day | None |
| Normal | Cheating, spam, offensive name, other | Within 2 working days | None |

Staffed hours at launch are Monday to Friday, 09:00 to 17:00 Jakarta time (UTC+7), when the Owner works the queue. Reports that arrive outside those hours wait until the next staffed hour, with urgent ones handled first; there is no phone alert.

### Review screen

- Left: the report (reason, note, reporter, time), merged duplicate reports, and the evidence the server captured (message with 20 messages around it, room chat copy, race replay link, profile or clan snapshot).
- Right: the reported player’s summary, sanction history, last 200 messages, and the sanction guideline that matches the reason.
- Actions: No action, Warn, Mute, Ranked ban, Name reset, Clan disband, Temporary ban, Permanent ban (second approval), Delete message, Escalate.
- Every action needs a reason chosen from a list plus optional free text; the player sees the list reason.
- Claiming a report locks it to that moderator for 15 minutes.

### After a decision

- The reporter gets an inbox message: “We reviewed your report and took action” or “We reviewed your report” (no details about the other player).
- The reported player gets the sanction notice, if any.
- Urgent cases involving a child’s safety follow the Privacy and compliance spec’s escalation rules, including reports to authorities where the law requires.

### Appeals

- One appeal per sanction, from the notice, up to 500 characters, within 14 days.
- Decided within 72 hours by a moderator who did not issue the sanction; while the Owner moderates alone, the Owner decides it no sooner than 24 hours after it arrives, re-reading the evidence from the start.
- Overturned: the sanction is revoked, its record marked overturned, and any lost LP or items restored.

## Sanction guidelines

Sanctions climb a ladder per kind of offence, so two moderators give the same sanction for the same history. A moderator can go one step higher or lower with a written reason.

| Offence | 1st | 2nd | 3rd | Then |
|---|---|---|---|---|
| Spam or flooding | Warning | Mute 1 hour | Mute 24 hours | Mute 7 days |
| Insults and harassment | Warning | Mute 24 hours | Mute 7 days | Ban 7 days |
| Hate speech (race, religion, gender, sexuality, disability) | Mute 7 days | Ban 7 days | Ban 30 days | Permanent ban |
| Sexual content | Mute 7 days | Ban 7 days | Ban 30 days | Permanent ban |
| Sharing someone else’s personal information | Mute 7 days and delete messages | Ban 30 days | Permanent ban |  |
| Threats of violence | Ban 30 days | Permanent ban |  |  |
| Sexual content involving a minor, or grooming | Permanent ban at once, evidence preserved, escalation per the Privacy and compliance spec |  |  |  |
| Offensive display name or clan name | Name reset | Name reset and mute 24 hours | Ban 7 days |  |
| Cheating (confirmed by replay) | Ranked ban 14 days and results voided | Ban 30 days | Permanent ban |  |
| Win trading or rating abuse | Ranked ban 30 days and LP reset to Bronze III | Permanent Ranked ban |  |  |
| Leaving Ranked races on purpose (10 or more in 24 hours) | Warning | Ranked ban 24 hours | Ranked ban 7 days |  |
| Ban evasion with a new account | Permanent ban of the new account; original ban extended by its full length |  |  |  |
| Payment fraud or chargeback abuse | Purchases blocked, review | Permanent ban |  |  |

- Offences expire from the ladder after 180 days without a new one.
- A player sharing their own personal information is not sanctioned: the moderator deletes the message and sends a safety notice, and for a player under 13 the case is treated as urgent.

## Banned words, chat and clan tools

The banned-word list guards names only; chat has no automatic filter, so moderators get live tools to act on channels quickly.

### Banned-word lists

- One list per language (English, Bahasa Indonesia), plus a shared list for slurs that are offensive in any language.
- Each entry has a match type: `contains` (blocked anywhere in the name) or `whole` (blocked only as a whole word, for short words that appear inside harmless names).
- A test box shows how a name is normalised and which entry it hits, so a moderator can check an entry before saving.
- The starting lists are built before launch from moderators’ own lists of slurs and insults in each language; each change is logged in the audit log.
- Changing the list never renames existing players; offensive existing names are handled through reports.

### Chat tools

| Tool | Effect | Roles |
|---|---|---|
| Live view | Streams regional and global channels with sender and report counts | Moderator and up |
| Search | By player, channel, text and time range, last 90 days | Moderator and up |
| Delete message | Removes it from every client and from history | Moderator and up |
| Slow mode | 1 message per 30 s per player in a regional or global channel, for a set time | Moderator and up |
| Freeze | Makes a regional or global channel read-only, for a set time | Admin and up |
| Disable channel | Turns a channel off by config (for example a country channel with no moderator who reads the language) | Admin and up |

### Clan tools

Rename a clan (name, tag or description) to a generated one, remove a member, transfer leadership, and disband. Each action sends an inbox notice to the leader with the reason.

## Config, experiments and catalog

Live-ops changes the game through config and content, never by editing the database by hand. Every change is a draft first, checked by a second person, then activated.

### Config changes

- Open the active version as a draft.
- Edit in the form view (generated from the schema, with units and allowed ranges) or the JSON view.
- The panel shows a diff against the active version and the schema check result.
- A second staff member with activate rights reviews and approves; the author cannot approve their own draft. Solo rule: while the Owner is the only staff member, the Owner approves their own draft after a review screen that shows the full diff and every high-risk key, held for 60 seconds before the Activate button unlocks.
- Activate. The panel shows which services have loaded the new version (all within 5 seconds).
- Rollback is one click to any earlier version, with a reason.

High-risk keys (prices, IAP products, spend limits, leave penalty, chest odds) show a warning banner on the diff and need an Admin or Owner to approve.

### Experiments

- Create: name, config path, variants with values, traffic split, audience (new players, countries, level range), start and planned end.
- Guardrails: experiments cannot touch race physics or anything that affects race performance; the schema refuses it.
- Results view: per variant D1, D7, races per daily player, ARPDAU and payer conversion, with sample sizes; an experiment runs at least 14 days or until every variant has 2,000 new players.
- End: pick the winning variant to write into the base config, or roll back.

### Catalog

- Item editor: id, slot, rarity, set, sources, coin price, gem price, season, release date, asset keys, localized names. Asset files are uploaded through the build pipeline, not the panel; the editor checks that asset keys exist in the asset manifest.
- An item can be hidden from the shop without being removed from players who own it.
- Items are never deleted once released, so inventories always resolve.

## Seasons, pass, events and shop

Seasons, events and shop pools are content records edited in the panel and scheduled ahead; the worker switches them on and off at their times.

### Season record

| Field | Example | Rule |
|---|---|---|
| Number and theme | Season 2, Clockwork Carnival | Theme drives the pass art and the shop’s season line |
| Start and end | Mondays 00:00 UTC, 6 weeks apart | No gap between seasons |
| Pass tiers | 50 tiers, each with a free reward and a Gold reward | Free track totals 300 gems; every tier has a reward on Gold |
| Season exclusives | 2 legendary sets plus about 40 items | Items must exist in the catalog before the season is scheduled |
| Ranked track pool | 15 track ids | At least one track from each of 8 worlds |
| League rewards | Gems and the league ink per peak league | From the GDD’s table |

A season must be fully scheduled at least 7 days before it starts; the panel’s checker refuses a season with missing items, a pass without 50 tiers, or overlapping dates.

### Weekly events

| Field | Values |
|---|---|
| Kind | Featured track, Twist (for example low gravity on all tracks, every surface ice, night mode), Clan race weekend |
| Track or pool | One track, or a list |
| Twist parameters | Gravity scale, surface override, visual theme; physics twists apply equally to every racer in the event |
| Duration | 2 to 4 days, usually Friday 00:00 UTC to Monday 00:00 UTC |
| Event tickets | Earned per race (placement table) and from event missions |
| Event shop | 6 to 10 items priced in tickets |

An event twist changes the rules for everyone in that event equally, so it never gives one racer an edge.

### Shop pools

- Daily pool: the list of items eligible for the daily shop, with weights per rarity.
- Featured slots: bundles with start and end times, price, item list and a per-player purchase limit.
- Price table per country for IAP products, using the payment providers’ supported currencies.
- The panel previews a sample daily shop for any player id and date before a pool goes live.

## Broadcasts and announcements

Broadcasts reach players in the inbox and, where they opted in, by push. Every broadcast is written in English and Bahasa Indonesia and targeted by audience.

| Field | Values |
|---|---|
| Channel | Inbox, push, or both |
| Audience | All, countries, level range, active in the last N days, league, payers or non-payers, age band (never offers to under-13 players) |
| Content | Title and body in both languages, optional reward attachment (inbox only), optional link to a game screen |
| Schedule | Send now or at a time; inbox expiry date |
| Limits | Push broadcasts count toward the player’s 2-a-day cap and respect quiet hours |

A reward attached to a broadcast is limited to compensation or season celebrations and follows the Compensation policy limits. Before sending, the panel shows the audience size and a preview in both languages.

## Maintenance mode

Maintenance stops new races and sign-ins while letting running races finish, so no player loses a race or LP to an update.

### Scheduled maintenance

- **At least 24 hours ahead:** create the window in the Maintenance screen with start, expected end and a message in both languages. The inbox announcement goes out and Home shows a banner with a countdown.
- **30 minutes before:** the banner turns amber; a push goes to players who opted in to announcements.
- **10 minutes before:** matchmaking stops creating Ranked rooms, so no Ranked race can still be running at the start.
- **At start:** `/v1/boot` returns maintenance for new sessions; matchmaking and Friends room starts are refused; the realtime socket sends `maintenance` to everyone; running races finish normally and their results are saved; players then see the maintenance screen.
- **During:** deploy, migrate, check. The Owner and Admins can play on a staff allowlist to test before opening.
- **End:** end the window; `/v1/boot` lets players in; a `config.changed` push makes waiting clients reload.
- If the work runs late, extend the window; the new end time is pushed and shown at once.

### Emergency maintenance

For a live incident (an exploit, data corruption, a payment fault), an Admin or Owner can start maintenance immediately. Running races still finish unless the incident is in the race server, in which case they are voided: no LP is lost, the leave penalty does not apply, and every player in a voided race gets the compensation set in the Compensation policy.

### Partial switches

Without full maintenance, config flags can switch off one area: Ranked queue, shop purchases, real-money purchases, chat channels, Friends rooms, a single event, or rewarded ads. The client hides or disables the matching entry with the copy from the catalog.

## Compensation policy

Compensation is paid in coins, gems or items through the inbox, never in money, and always matched to what players lost.

| What happened | Who gets it | Amount |
|---|---|---|
| Unplanned outage under 1 hour | Players active in the 24 hours before | 500 coins |
| Unplanned outage 1 to 4 hours | Same | 1,000 coins and 50 gems |
| Unplanned outage over 4 hours | Same | 2,000 coins, 100 gems, and the event or pass end moved by the outage length |
| Planned maintenance running over by more than 1 hour | Players active in the 24 hours before | 500 coins |
| Race voided by a server fault | Every real player in that race | The race’s rewards at 1st-place rates; LP unchanged |
| A bug that took currency or items | Each affected player, from the ledger | Exactly what was lost, plus 10% |
| A purchase granted late (over 1 hour) | The buyer | 10% of the purchase’s gems as a bonus |

Support may grant up to 500 gems and 20,000 coins per player per day for individual cases; anything above needs an Admin. Every compensation has a reason in the audit log and appears in the player’s inbox with an explanation.

## Live-ops calendar

Every season follows the same 6-week rhythm, so players learn when new things arrive and live-ops works to a fixed checklist. Seasons start and end on Mondays at 00:00 UTC.

| Week | Season and pass | Ranked | Weekend event (Fri to Mon) | Shop | Messages |
|---|---|---|---|---|---|
| 1 | Season starts, pass opens, season set 1 in the Gold track | Opens with the new 15-track pool after resets | Featured track from the new pool | Season legendary set 1 featured | Inbox and email (opt-in) announce the season |
| 2 |  |  | Twist event | Regular rotation |  |
| 3 |  |  | Clan race weekend | Bundle of world sets | Clan goal reminder push |
| 4 | Mid-season tier bonus weekend (double pass XP) |  | Featured track | Season legendary set 2 featured | Push: double pass XP weekend |
| 5 | Next season must be fully scheduled by Monday |  | Twist event | Regular rotation |  |
| 6 | Season ends Monday 00:00 UTC; unclaimed rewards to inbox | Ends; rewards by peak league | Last-chance event with bonus tickets | Last chance on season items | Push and inbox: 24 hours left |

### Weekly checklist

- Monday: review last week’s KPIs and experiment results; clan reset paid out (automatic).
- Wednesday: prepare the weekend event and its shop; schedule announcements.
- Friday: event goes live (automatic); watch the dashboard for the first hour.
- Each working day (Monday to Friday, 09:00 to 17:00 Jakarta time): work the reports and Support queues to the review targets; check payments and alerts.

## Incident runbooks

Each runbook starts the same way: open an incident note in the admin Dashboard (time, symptom, who is on it), post a status line on the game’s Home banner if players can see the problem, and write the timeline as you go.

| Incident | Signs | First steps | Recovery |
|---|---|---|---|
| API down | Uptime check fails; boot errors | Check containers and logs; restart `api`; check PostgreSQL and Valkey health | If not back in 15 minutes, start emergency maintenance; compensate per policy |
| Race server overloaded | p95 tick time over 8 ms; desync count rising | Lower `matchmaking` room creation rate in config; add a `game` process | Add capacity; check the load test assumptions |
| Payments not granting | Orders stuck in `paid`; webhook errors | Check webhook signature secret and endpoint; re-run grants from Orders | Compensate late grants per policy |
| Exploit found (currency or items) | Ledger spikes for a reason; reports | Switch off the affected area with a partial switch; snapshot ledger | Fix, then remove exploited gains from the ledger with a reason; sanction knowing abusers per the ladder |
| Cheating wave | Replay audit mismatches; strike flags | Raise the replay audit rate to 100% for flagged accounts; review | Void affected results, Ranked bans per the ladder |
| Chat raid or spam wave | Report spike on one channel | Slow mode or freeze the channel | Mute or ban offenders; unfreeze |
| Data breach suspected | Unknown admin logins, data seen outside | Revoke all staff sessions, rotate all secrets, preserve logs | Follow the breach notification steps in the Privacy and compliance spec |
| Database lost or corrupted | Errors on write; integrity failures | Emergency maintenance; stop writes | Point-in-time restore from pgBackRest to the last good minute; replay webhooks from the payment providers since then |

After every incident that players noticed, write a short report within 3 days: what happened, how long, who was affected, what was fixed, and what changes so it does not happen again.
