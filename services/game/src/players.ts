import { activeSanctions, capabilities, currentSeason, getLoadout, hasKind, loadGateInput } from '@inkwheel/core';
import type { GameConfig } from '@inkwheel/config';
import { getDb } from '@inkwheel/db';
import type { Loadout } from '@inkwheel/proto';

export interface RoomPlayer {
  id: string;
  name: string;
  level: number;
  country: string;
  rating: number;
  loadout: Loadout;
  clanTag: string | null;
  clanId: string | null;
  league: { league: string; division: number } | null;
  /** Free text allowed with non-friends in room chat. */
  freeChatStrangers: boolean;
  quickChatStrangers: boolean;
  muted: boolean;
  rankedBanned: boolean;
  online: boolean;
  racesTotal: number;
  worldsUnlocked: number[];
}

export async function loadRoomPlayer(id: string, cfg: GameConfig, family: 'casual' | 'ranked' = 'casual'): Promise<RoomPlayer> {
  const db = getDb();
  const p = await db.selectFrom('players').select(['id', 'display_name', 'level', 'country', 'races_total']).where('id', '=', id).executeTakeFirstOrThrow();
  const [lo, rating, clan, sanctions, gate, s] = await Promise.all([
    getLoadout(id),
    db.selectFrom('ratings').select('rating').where('player_id', '=', id).where('family', '=', family).executeTakeFirst(),
    db.selectFrom('clan_members').innerJoin('clans', 'clans.id', 'clan_members.clan_id').select(['clans.id', 'clans.tag']).where('clan_members.player_id', '=', id).executeTakeFirst(),
    activeSanctions(id),
    loadGateInput(id),
    currentSeason(cfg),
  ]);
  const ls = await db.selectFrom('league_state').select(['league', 'division']).where('player_id', '=', id).where('season_id', '=', s.id).executeTakeFirst();
  const caps = capabilities(gate, cfg);
  const { WORLDS } = await import('@inkwheel/catalog');
  return {
    id,
    name: p.display_name as string,
    level: Number(p.level),
    country: p.country as string,
    rating: Number(rating?.rating ?? 1500),
    loadout: lo,
    clanTag: (clan?.tag as string) ?? null,
    clanId: (clan?.id as string) ?? null,
    league: ls ? { league: ls.league as string, division: Number(ls.division) } : null,
    freeChatStrangers: caps.freeChatStrangers,
    quickChatStrangers: caps.quickChatStrangers,
    muted: !!hasKind(sanctions, 'mute'),
    rankedBanned: !!hasKind(sanctions, 'ranked_ban'),
    online: caps.online,
    racesTotal: Number(p.races_total),
    worldsUnlocked: WORLDS.filter((w) => w.unlockLevel <= Number(p.level)).map((w) => w.id),
  };
}
