-- Shop chests: how many items a player has opened since their last legendary, per chest kind (the pity counter).
create table if not exists gacha_pity (
  player_id uuid not null references players(id) on delete cascade,
  kind text not null,
  opens int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (player_id, kind)
);
