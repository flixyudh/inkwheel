-- Indexes found by a foreign-key audit and a 300-player load run with pg_stat_statements.

-- Track leaderboards read the best times of one track in order: without this they scan every row.
create index if not exists best_times_track_ms on best_times (track_id, best_ms);

-- Cascade deletes (player deletion, clan disband, season/ticket cleanup) look up child rows by these columns.
create index if not exists player_names_player on player_names (player_id);
create index if not exists ad_reward_tokens_player on ad_reward_tokens (player_id);
create index if not exists pass_progress_season on pass_progress (season_id);
create index if not exists blocks_blocked on blocks (blocked);
create index if not exists mutes_muted on mutes (muted);
create index if not exists clan_requests_player on clan_requests (player_id);
create index if not exists clan_race_results_clan on clan_race_results (clan_id);
create index if not exists inbox_broadcast_reads_player on inbox_broadcast_reads (player_id);
create index if not exists push_subscriptions_player on push_subscriptions (player_id);
create index if not exists data_exports_player on data_exports (player_id);
create index if not exists support_tickets_player on support_tickets (player_id);
create index if not exists support_messages_ticket on support_messages (ticket_id, created_at);
create index if not exists appeals_sanction on appeals (sanction_id);
create index if not exists staff_sessions_staff on staff_sessions (staff_id);
create index if not exists staff_sessions_expires on staff_sessions (expires_at);

-- Moderation lookups by who was reported and who reported.
create index if not exists reports_target on reports (target_player, created_at desc);
create index if not exists reports_reporter on reports (reporter, created_at desc);

-- Expired sign-in rows are purged by the worker; these keep the purge cheap.
create index if not exists session_expires on "session" ("expiresAt");
create index if not exists verification_expires on "verification" ("expiresAt");

-- Name search ("starts with" and "contains") for friends, clans and the admin panel.
create extension if not exists pg_trgm;
create index if not exists players_name_trgm on players using gin (name_lower gin_trgm_ops);
create index if not exists clans_name_trgm on clans using gin (name_lower gin_trgm_ops);

-- Query statistics for tuning (needs shared_preload_libraries=pg_stat_statements, set in the compose files).
do $$ begin
  create extension if not exists pg_stat_statements;
exception when others then
  raise notice 'pg_stat_statements not available: %', sqlerrm;
end $$;
