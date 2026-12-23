-- Admin panel additions (Live-ops and admin spec).
-- A permanent ban issued by a Moderator waits for an Admin's approval.
create table if not exists pending_sanctions (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null,
  kind text not null,
  offence text,
  reason text not null,
  note text,
  report_id uuid,
  requested_by uuid not null,
  created_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision text
);
alter table staff add column if not exists must_change_password boolean not null default false;
alter table staff add column if not exists failed_logins int not null default 0;
alter table staff add column if not exists locked_until timestamptz;
alter table staff_sessions add column if not exists expires_at timestamptz not null default now() + interval '12 hours';
alter table admin_audit add column if not exists ip inet;
alter table config_versions add column if not exists reviewed_by uuid;
alter table config_versions add column if not exists review_started_at timestamptz;
-- Staff who may play during maintenance (Live-ops spec: staff allowlist).
create table if not exists maintenance_allowlist (player_id uuid primary key references players(id) on delete cascade, added_by uuid not null, created_at timestamptz not null default now());
