import { levelFromXp, type GameConfig } from '@inkwheel/config';
import { sql, type Tx } from '@inkwheel/db';
import type { RewardBundle } from '@inkwheel/proto';
import { rollChest } from './chests.js';
import { currentSeason } from './seasons.js';

export interface XpResult {
  levelUp: { from: number; to: number; rewards: RewardBundle } | null;
  /** Coins and items earned by levelling; the caller grants them in the same economy change. */
  coins: number;
  items: { itemId: string; source: string }[];
}

/** Adds player XP inside a transaction, applying level and prestige rewards (GDD Player level). */
export async function addXp(tx: Tx, playerId: string, xp: number, cfg: GameConfig): Promise<XpResult> {
  if (xp <= 0) return { levelUp: null, coins: 0, items: [] };
  const p = await tx.selectFrom('players').select(['xp']).where('id', '=', playerId).forUpdate().executeTakeFirstOrThrow();
  const before = levelFromXp(cfg, Number(p.xp));
  const newXp = Number(p.xp) + xp;
  const after = levelFromXp(cfg, newXp);
  await tx.updateTable('players').set({ xp: newXp, level: after.level, prestige: after.prestige }).where('id', '=', playerId).execute();
  if (after.level === before.level && after.prestige === before.prestige) return { levelUp: null, coins: 0, items: [] };
  const owned = new Set((await tx.selectFrom('inventory').select('item_id').where('player_id', '=', playerId).execute()).map((r) => r.item_id as string));
  let coins = 0;
  const items: { itemId: string; source: string }[] = [];
  const gained = after.prestige > before.prestige ? cfg.levels.maxLevel - before.level : after.level - before.level;
  coins += Math.max(0, gained) * cfg.levels.coinsPerLevel;
  for (let l = before.level + 1; l <= (after.prestige > before.prestige ? cfg.levels.maxLevel : after.level); l++) {
    if (l % cfg.levels.cosmeticEvery === 0) {
      const ch = rollChest(cfg, 'level', owned);
      coins += ch.coins;
      for (const it of ch.items) {
        owned.add(it);
        items.push({ itemId: it, source: 'level' });
      }
    }
  }
  for (let k = before.prestige; k < after.prestige; k++) {
    const ch = rollChest(cfg, 'prestige', owned);
    coins += ch.coins;
    for (const it of ch.items) items.push({ itemId: it, source: 'level' });
  }
  return { levelUp: { from: before.level, to: after.level, rewards: { coins, items: items.map((i) => i.itemId) } }, coins, items };
}

/** Adds season pass XP for the current season (no-op before Season 1 exists). */
export async function addPassXp(tx: Tx, playerId: string, passXp: number, cfg: GameConfig): Promise<void> {
  if (passXp <= 0) return;
  const s = await currentSeason(cfg);
  await sql`insert into pass_progress (player_id, season_id, pass_xp) values (${playerId}, ${s.id}, ${passXp})
    on conflict (player_id, season_id) do update set pass_xp = pass_progress.pass_xp + ${passXp}`.execute(tx);
}
