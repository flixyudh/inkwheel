-- Inkwheel schema v1. Better Auth tables ("user", session, account, verification) are created by
-- migration 000_auth.sql. Every game table references players.id.
create extension if not exists pgcrypto;

create table players (
  id uuid primary key default gen_random_uuid(),
  auth_user_id text unique references "user"(id) on delete set null,
  display_name text not null,
  name_lower text unique not null,
  name_changes int not null default 0,
  friend_code char(8) unique not null,
  country char(2) not null,
  country_changed_at timestamptz,
  language text not null default 'en',
  time_zone text not null default 'Asia/Jakarta',
  birth_year smallint,
  birth_month smallint,
  age_band text not null default 'unknown' check (age_band in ('unknown','under13','13to15','16to17','adult')),
  age_set_at timestamptz,
  consent_status text not null default 'not_needed' check (consent_status in ('not_needed','pending','granted','denied','revoked','lapsed')),
  kws_parent_ref text,
  level int not null default 1,
  xp bigint not null default 0,
  prestige int not null default 0,
  races_total int not null default 0,
  wins_total int not null default 0,
  podiums_total int not null default 0,
  is_payer boolean not null default false,
  no_ads boolean not null default false,
  tutorial_done boolean not null default false,
  first_session_at timestamptz not null default now(),
  sessions_count int not null default 0,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  status text not null default 'active' check (status in ('active','orphaned','deletion_pending','deleted','suspended')),
  deletion_scheduled_at timestamptz,
  flags text[] not null default '{}',
  shadow_queue boolean not null default false
);
create index players_last_seen on players (last_seen_at);
create index players_status on players (status);

create table player_names (player_id uuid not null references players(id) on delete cascade, name text not null, changed_at timestamptz not null default now());
create index on player_names (lower(name));

create table player_settings (
  player_id uuid primary key references players(id) on delete cascade,
  chat_regional boolean not null default true,
  chat_global boolean not null default true,
  dm_policy text not null default 'friends' check (dm_policy in ('friends','nobody')),
  push_kinds text[] not null default '{}',
  email_optins text[] not null default '{}',
  quiet_start smallint not null default 22,
  quiet_end smallint not null default 8,
  ads_personalised boolean not null default false,
  analytics_opt_out boolean not null default false,
  privacy_choice_at timestamptz,
  privacy_text_version text,
  gpc boolean not null default false,
  client jsonb not null default '{}'
);

-- economy
create table wallets (
  player_id uuid primary key references players(id) on delete cascade,
  coins bigint not null default 0 check (coins >= 0),
  gems bigint not null default 0 check (gems >= 0),
  event_tickets jsonb not null default '{}'
);
create table ledger (
  id bigserial primary key,
  player_id uuid,
  player_hash text,
  currency text not null,
  delta bigint not null,
  balance_after bigint not null,
  reason text not null,
  ref text,
  idempotency_key text,
  created_at timestamptz not null default now()
);
create index on ledger (player_id, id desc);
create index on ledger (reason, created_at);
create table inventory (
  player_id uuid not null references players(id) on delete cascade,
  item_id text not null,
  source text not null,
  is_new boolean not null default true,
  acquired_at timestamptz not null default now(),
  primary key (player_id, item_id)
);
create table loadouts (
  player_id uuid primary key references players(id) on delete cascade,
  rider text, vehicle text, ink text, trail text, burst text,
  emotes text[] not null default '{}',
  pose text, frame text, banner text
);
create table economy_changes (
  idempotency_key text primary key,
  player_id uuid,
  result jsonb not null,
  created_at timestamptz not null default now()
);

-- real money: donations through tip platforms (Saweria first)
create table order_codes (
  code text primary key,
  player_id uuid not null references players(id) on delete cascade,
  provider text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index on order_codes (player_id);
create table orders (
  id uuid primary key default gen_random_uuid(),
  player_id uuid references players(id) on delete set null,
  player_hash text,
  product_id text not null,
  provider text not null,
  provider_ref text unique,
  amount_minor bigint not null,
  currency char(3) not null,
  gems int not null default 0,
  status text not null check (status in ('created','paid','granted','refunded','failed','unmatched','held')),
  hold_reason text,
  donor_name text,
  message text,
  raw jsonb,
  created_at timestamptz not null default now(),
  granted_at timestamptz
);
create index on orders (status, created_at);
create index on orders (player_id, created_at desc);
create table spend_limits (
  player_id uuid not null references players(id) on delete cascade,
  month char(7) not null,
  spent_idr bigint not null default 0,
  primary key (player_id, month)
);
create table ad_reward_tokens (
  token text primary key,
  player_id uuid not null references players(id) on delete cascade,
  placement text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create table purchase_limits (
  player_id uuid not null references players(id) on delete cascade,
  offer_id text not null,
  count int not null default 0,
  primary key (player_id, offer_id)
);

-- progression
create table missions (
  player_id uuid not null references players(id) on delete cascade,
  slot text not null,
  template_id text not null,
  progress int not null default 0,
  target int not null,
  claimed boolean not null default false,
  period_start date not null,
  rerolls int not null default 0,
  primary key (player_id, slot, period_start)
);
create table daily_state (
  player_id uuid not null references players(id) on delete cascade,
  day date not null,
  gift_claimed boolean not null default false,
  chest_claimed boolean not null default false,
  rerolls_used int not null default 0,
  ad_rerolls_used int not null default 0,
  ad_rewards int not null default 0,
  shop_free_coins int not null default 0,
  friend_bonus boolean not null default false,
  primary key (player_id, day)
);
create table seasons (
  id serial primary key,
  number int unique not null,
  theme text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  pass jsonb not null,
  ranked_pool text[] not null default '{}',
  status text not null default 'scheduled' check (status in ('scheduled','active','closed'))
);
create table pass_progress (
  player_id uuid not null references players(id) on delete cascade,
  season_id int not null references seasons(id),
  pass_xp int not null default 0,
  gold boolean not null default false,
  claimed_free int[] not null default '{}',
  claimed_gold int[] not null default '{}',
  skips_week char(8),
  skips_count int not null default 0,
  primary key (player_id, season_id)
);
create table ratings (
  player_id uuid not null references players(id) on delete cascade,
  family text not null,
  rating real not null default 1500,
  rd real not null default 350,
  vol real not null default 0.06,
  games int not null default 0,
  primary key (player_id, family)
);
create table league_state (
  player_id uuid not null references players(id) on delete cascade,
  season_id int not null references seasons(id),
  league text not null default 'bronze',
  division smallint not null default 3,
  lp int not null default 0,
  peak text not null default 'bronze',
  peak_division smallint not null default 3,
  protect_races smallint not null default 0,
  races int not null default 0,
  rewarded boolean not null default false,
  primary key (player_id, season_id)
);
create index on league_state (season_id, league, lp desc);
create table tour_stars (
  player_id uuid not null references players(id) on delete cascade,
  track_id text not null,
  stars smallint not null,
  best_ms int,
  primary key (player_id, track_id)
);
create table world_chests (
  player_id uuid not null references players(id) on delete cascade,
  world_id int not null,
  claimed int not null default 0,
  primary key (player_id, world_id)
);
create table best_times (
  player_id uuid not null references players(id) on delete cascade,
  track_id text not null,
  best_ms int not null,
  set_at timestamptz not null default now(),
  primary key (player_id, track_id)
);
create table achievements (
  player_id uuid not null references players(id) on delete cascade,
  badge text not null,
  earned_at timestamptz not null default now(),
  primary key (player_id, badge)
);

-- races
create table races (
  id uuid primary key,
  mode text not null,
  track_id text not null,
  season_id int,
  seed bigint not null,
  room_id text,
  event_id uuid,
  started_at timestamptz,
  ended_at timestamptz,
  config_version int not null,
  wrap_up_ticks int not null,
  max_ticks int not null,
  voided boolean not null default false,
  audit_status text
);
create index on races (ended_at);
create table race_entries (
  race_id uuid not null references races(id) on delete cascade,
  slot smallint not null,
  player_id uuid references players(id) on delete set null,
  bot_tier text,
  bot_name text,
  rating real,
  place smallint,
  finish_ms int,
  distance real,
  left_race boolean not null default false,
  away_ms int not null default 0,
  lp_delta int,
  wheels_used int,
  falls int,
  strikes int not null default 0,
  primary key (race_id, slot)
);
create index on race_entries (player_id, race_id);
create table race_inputs (
  race_id uuid not null references races(id) on delete cascade,
  slot smallint not null,
  player_id uuid,
  inputs bytea not null,
  created_at timestamptz not null default now(),
  primary key (race_id, slot)
);

-- social
create table friendships (
  a uuid not null references players(id) on delete cascade,
  b uuid not null references players(id) on delete cascade,
  since timestamptz not null default now(),
  favourite_a boolean not null default false,
  favourite_b boolean not null default false,
  primary key (a, b),
  check (a < b)
);
create index on friendships (b);
create table friend_requests (
  from_id uuid not null references players(id) on delete cascade,
  to_id uuid not null references players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (from_id, to_id)
);
create index on friend_requests (to_id);
create table blocks (
  blocker uuid not null references players(id) on delete cascade,
  blocked uuid not null references players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);
create table mutes (
  muter uuid not null references players(id) on delete cascade,
  muted uuid not null references players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (muter, muted)
);
create table clans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_lower text unique not null,
  tag text not null,
  description text not null default '',
  emblem jsonb not null,
  join_rule text not null check (join_rule in ('open','request','invite')),
  min_level int not null default 10,
  level int not null default 1,
  points bigint not null default 0,
  weekly_points int not null default 0,
  country char(2),
  league_group int,
  created_at timestamptz not null default now(),
  status text not null default 'active' check (status in ('active','disbanded'))
);
create table clan_members (
  clan_id uuid not null references clans(id) on delete cascade,
  player_id uuid unique not null references players(id) on delete cascade,
  role text not null check (role in ('leader','officer','member')),
  joined_at timestamptz not null default now(),
  weekly_points int not null default 0,
  primary key (clan_id, player_id)
);
create table clan_requests (
  clan_id uuid not null references clans(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  kind text not null check (kind in ('request','invite')),
  created_at timestamptz not null default now(),
  primary key (clan_id, player_id, kind)
);
create table clan_race_results (
  id bigserial primary key,
  clan_id uuid not null references clans(id) on delete cascade,
  race_id uuid not null,
  player_id uuid,
  points int not null,
  created_at timestamptz not null default now()
);

-- chat (DMs, clan, regional, global; room chats are never stored)
create table chat_messages (
  id bigserial primary key,
  channel text not null,
  sender uuid,
  body text,
  quick_id int,
  kind text not null default 'text' check (kind in ('text','quick')),
  created_at timestamptz not null default now(),
  deleted_by text,
  held_by_report boolean not null default false
);
create index on chat_messages (channel, id desc);
create index on chat_messages (sender, id desc);

-- inbox and notifications
create table inbox (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references players(id) on delete cascade,
  type text not null,
  title_key text not null,
  body_key text not null,
  params jsonb not null default '{}',
  rewards jsonb,
  action jsonb,
  read_at timestamptz,
  claimed_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index on inbox (player_id, created_at desc);
create table inbox_broadcasts (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  title jsonb not null,
  body jsonb not null,
  params jsonb not null default '{}',
  rewards jsonb,
  link text,
  audience jsonb not null,
  channels text[] not null default '{inbox}',
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  created_by uuid not null,
  sent_at timestamptz
);
create table inbox_broadcast_reads (
  broadcast_id uuid not null references inbox_broadcasts(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  read_at timestamptz,
  claimed_at timestamptz,
  primary key (broadcast_id, player_id)
);
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references players(id) on delete cascade,
  endpoint text unique not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create table push_log (player_id uuid not null, day date not null, count int not null default 0, primary key (player_id, day));
create table email_suppressions (email text primary key, reason text not null, created_at timestamptz not null default now());

-- consent, privacy and moderation
create table consent (
  player_id uuid primary key references players(id) on delete cascade,
  kws_request_ref text,
  status text not null,
  permissions jsonb not null default '{}',
  requested_at timestamptz,
  decided_at timestamptz,
  last_resend_at timestamptz
);
create table privacy_requests (
  id uuid primary key default gen_random_uuid(),
  player_id uuid,
  kind text not null check (kind in ('access','correction','withdraw','restrict','object','deletion','other')),
  channel text not null check (channel in ('self_serve','email')),
  received_at timestamptz not null default now(),
  due_at timestamptz not null,
  completed_at timestamptz,
  note text,
  handled_by uuid
);
create table data_exports (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references players(id) on delete cascade,
  status text not null default 'queued',
  token text unique,
  path text,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  expires_at timestamptz
);
create table support_tickets (
  id uuid primary key default gen_random_uuid(),
  player_id uuid references players(id) on delete set null,
  source text not null check (source in ('form','email')),
  from_email text,
  topic text not null,
  body text not null,
  race_id uuid,
  status text not null default 'open' check (status in ('open','waiting','closed')),
  assignee uuid,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create table support_messages (
  id bigserial primary key,
  ticket_id uuid not null references support_tickets(id) on delete cascade,
  author text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create table reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null,
  target_player uuid,
  target_type text not null check (target_type in ('player','message','profile','clan','room','race')),
  target_id text not null,
  reason text not null,
  note text,
  evidence jsonb not null,
  priority text not null default 'normal' check (priority in ('urgent','high','normal')),
  status text not null default 'open' check (status in ('open','claimed','resolved')),
  assignee uuid,
  claimed_until timestamptz,
  merged_into uuid,
  decision text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index on reports (status, priority, created_at);
create table sanctions (
  id uuid primary key default gen_random_uuid(),
  player_id uuid,
  clan_id uuid,
  kind text not null check (kind in ('warning','mute','ranked_ban','name_reset','clan_disband','temp_ban','perm_ban','purchase_block')),
  offence text,
  reason text not null,
  note text,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  issued_by uuid not null,
  approved_by uuid,
  report_id uuid,
  revoked_at timestamptz,
  overturned boolean not null default false
);
create index on sanctions (player_id, starts_at desc);
create table appeals (
  id uuid primary key default gen_random_uuid(),
  sanction_id uuid not null references sanctions(id) on delete cascade,
  player_id uuid,
  text text not null,
  status text not null default 'open' check (status in ('open','upheld','overturned')),
  created_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz
);
create table banned_words (
  id serial primary key,
  lang text not null,
  word text not null,
  match text not null default 'contains' check (match in ('contains','whole')),
  created_at timestamptz not null default now(),
  unique (lang, word)
);
create table evidence_store (
  id uuid primary key default gen_random_uuid(),
  case_ref text not null,
  player_id uuid,
  data jsonb not null,
  created_at timestamptz not null default now(),
  released_at timestamptz
);
create table ban_hashes (hash text primary key, kind text not null, created_at timestamptz not null default now(), expires_at timestamptz not null);
create table account_flags (
  id bigserial primary key,
  player_id uuid not null,
  kind text not null,
  detail jsonb not null default '{}',
  race_id uuid,
  status text not null default 'open',
  created_at timestamptz not null default now()
);
create table breach_register (
  id uuid primary key default gen_random_uuid(),
  detected_at timestamptz not null,
  summary text not null,
  data_kinds text[] not null default '{}',
  players_affected int,
  countries text[] not null default '{}',
  notifiable boolean,
  actions text,
  notified jsonb not null default '{}',
  created_by uuid not null,
  created_at timestamptz not null default now()
);

-- config and live ops
create table config_versions (
  version serial primary key,
  data jsonb not null,
  author uuid,
  approver uuid,
  note text,
  status text not null default 'draft' check (status in ('draft','approved','active','retired')),
  created_at timestamptz not null default now(),
  activated_at timestamptz
);
create table events_live (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('featured','twist','clan_weekend')),
  name jsonb not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  tracks text[] not null,
  twist jsonb not null default '{}',
  shop jsonb not null default '[]',
  ticket_table int[] not null default '{20,16,13,10,8,6,5,4}',
  status text not null default 'scheduled'
);
create table maintenance (
  id serial primary key,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  message jsonb not null,
  status text not null default 'scheduled' check (status in ('scheduled','active','ended','cancelled')),
  emergency boolean not null default false,
  created_by uuid
);
create table featured_offers (
  id text primary key,
  name jsonb not null,
  items text[] not null,
  gem_price int not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  per_player_limit int not null default 1,
  hidden boolean not null default false
);
create table catalog_overrides (item_id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table incidents (
  id uuid primary key default gen_random_uuid(),
  symptom text not null,
  owner uuid,
  timeline jsonb not null default '[]',
  banner jsonb,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create table job_runs (name text primary key, last_run timestamptz, last_ok timestamptz, detail jsonb);

-- staff and audit
create table staff (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  name text not null,
  roles text[] not null,
  password_hash text not null,
  totp_secret text,
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create table staff_sessions (
  token_hash text primary key,
  staff_id uuid not null references staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  ip inet
);
create table admin_audit (
  id bigserial primary key,
  staff_id uuid not null,
  role text not null,
  action text not null,
  target_type text,
  target_id text,
  before jsonb,
  after jsonb,
  reason text,
  ip inet,
  created_at timestamptz not null default now()
);
create index on admin_audit (created_at desc);

-- idempotency
create table idempotency (
  key text primary key,
  player_id uuid,
  status int not null,
  response jsonb not null,
  created_at timestamptz not null default now()
);

-- analytics (partitioned by month)
create table analytics_events (
  player_id uuid,
  name text not null,
  props jsonb not null default '{}',
  config_version int,
  variants jsonb,
  client_ts timestamptz,
  server_ts timestamptz not null default now()
) partition by range (server_ts);

create or replace function ensure_analytics_partition(d date) returns void language plpgsql as $$
declare
  start_d date := date_trunc('month', d)::date;
  end_d date := (date_trunc('month', d) + interval '1 month')::date;
  pname text := 'analytics_events_' || to_char(start_d, 'YYYY_MM');
begin
  execute format('create table if not exists %I partition of analytics_events for values from (%L) to (%L)', pname, start_d, end_d);
end $$;
select ensure_analytics_partition(current_date);
select ensure_analytics_partition((current_date + interval '1 month')::date);
