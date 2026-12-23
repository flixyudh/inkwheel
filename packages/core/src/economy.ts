import { ITEMS_BY_ID } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import { getDb, sql, type Tx } from '@inkwheel/db';
import { ApiError, type Wallet } from '@inkwheel/proto';
import { toPlayer } from './publish.js';

export type LedgerReason =
  | 'race_reward'
  | 'shop_buy'
  | 'donation'
  | 'mission'
  | 'admin_grant'
  | 'admin_remove'
  | 'level_up'
  | 'pass'
  | 'pass_skip'
  | 'chest'
  | 'inbox'
  | 'league'
  | 'tour_chest'
  | 'daily_gift'
  | 'ad_reward'
  | 'name_change'
  | 'duplicate_refund'
  | 'event'
  | 'clan_goal'
  | 'compensation'
  | 'reroll'
  | 'refund'
  | 'starter';

export interface EconomyChange {
  playerId: string;
  idempotencyKey: string;
  reason: LedgerReason;
  ref?: string;
  currency?: { coins?: number; gems?: number; eventTickets?: Record<string, number> };
  items?: { itemId: string; source: string }[];
}

export interface EconomyResult {
  wallet: Wallet;
  itemsGranted: string[];
  duplicates: string[];
  refundCoins: number;
  repeated: boolean;
}

/**
 * The only code that touches wallets, ledger and inventory. One transaction, idempotent by key:
 * a repeated key returns the first result. Duplicate items become coins in the same transaction.
 */
export async function applyEconomy(change: EconomyChange, cfg: GameConfig, txIn?: Tx): Promise<EconomyResult> {
  const run = async (tx: Tx): Promise<EconomyResult> => {
    const prior = await tx.selectFrom('economy_changes').select('result').where('idempotency_key', '=', change.idempotencyKey).executeTakeFirst();
    if (prior) {
      const r = (typeof prior.result === 'string' ? JSON.parse(prior.result) : prior.result) as EconomyResult;
      return { ...r, repeated: true };
    }
    await tx.insertInto('wallets').values({ player_id: change.playerId }).onConflict((oc) => oc.column('player_id').doNothing()).execute();
    const w = await tx.selectFrom('wallets').selectAll().where('player_id', '=', change.playerId).forUpdate().executeTakeFirstOrThrow();
    let coins = Number(w.coins);
    let gems = Number(w.gems);
    const tickets: Record<string, number> = { ...((typeof w.event_tickets === 'string' ? JSON.parse(w.event_tickets) : w.event_tickets) as Record<string, number>) };
    const ledger: { currency: string; delta: number; balance_after: number; reason: string }[] = [];
    const dc = change.currency?.coins ?? 0;
    const dg = change.currency?.gems ?? 0;
    if (dc) {
      if (coins + dc < 0) throw new ApiError(409, 'NOT_ENOUGH_COINS');
      coins += dc;
      ledger.push({ currency: 'coins', delta: dc, balance_after: coins, reason: change.reason });
    }
    if (dg) {
      if (gems + dg < 0) throw new ApiError(409, 'NOT_ENOUGH_GEMS');
      gems += dg;
      ledger.push({ currency: 'gems', delta: dg, balance_after: gems, reason: change.reason });
    }
    for (const [ev, d] of Object.entries(change.currency?.eventTickets ?? {})) {
      const cur = tickets[ev] ?? 0;
      if (cur + d < 0) throw new ApiError(409, 'NOT_ENOUGH_COINS', 'not enough event tickets');
      tickets[ev] = cur + d;
      ledger.push({ currency: `tickets:${ev}`, delta: d, balance_after: cur + d, reason: change.reason });
    }
    const itemsGranted: string[] = [];
    const duplicates: string[] = [];
    let refund = 0;
    for (const it of change.items ?? []) {
      const item = ITEMS_BY_ID.get(it.itemId);
      if (!item) throw new ApiError(400, 'NOT_FOUND', `unknown item ${it.itemId}`);
      const ins = await tx
        .insertInto('inventory')
        .values({ player_id: change.playerId, item_id: it.itemId, source: it.source })
        .onConflict((oc) => oc.columns(['player_id', 'item_id']).doNothing())
        .returning('item_id')
        .executeTakeFirst();
      if (ins) itemsGranted.push(it.itemId);
      else {
        duplicates.push(it.itemId);
        refund += item.coinPrice ? Math.round(item.coinPrice * cfg.rewards.duplicateRefundRate) : cfg.rewards.duplicateRefundNoPrice;
      }
    }
    if (refund) {
      coins += refund;
      ledger.push({ currency: 'coins', delta: refund, balance_after: coins, reason: 'duplicate_refund' });
    }
    await tx
      .updateTable('wallets')
      .set({ coins, gems, event_tickets: JSON.stringify(tickets) })
      .where('player_id', '=', change.playerId)
      .execute();
    for (const [i, l] of ledger.entries()) {
      await tx
        .insertInto('ledger')
        .values({ player_id: change.playerId, ...l, ref: change.ref ?? null, idempotency_key: i === 0 ? change.idempotencyKey : null })
        .execute();
    }
    const result: EconomyResult = { wallet: { coins, gems, eventTickets: tickets }, itemsGranted, duplicates, refundCoins: refund, repeated: false };
    await tx.insertInto('economy_changes').values({ idempotency_key: change.idempotencyKey, player_id: change.playerId, result: JSON.stringify(result) }).execute();
    return result;
  };
  const res = txIn ? await run(txIn) : await getDb().transaction().execute(run);
  if (!txIn && !res.repeated) await toPlayer(change.playerId, { t: 'wallet', d: res.wallet });
  return res;
}

export async function getWallet(playerId: string): Promise<Wallet> {
  const w = await getDb().selectFrom('wallets').selectAll().where('player_id', '=', playerId).executeTakeFirst();
  if (!w) return { coins: 0, gems: 0, eventTickets: {} };
  return { coins: Number(w.coins), gems: Number(w.gems), eventTickets: (typeof w.event_tickets === 'string' ? JSON.parse(w.event_tickets) : w.event_tickets) as Record<string, number> };
}

export async function ownedItems(playerId: string): Promise<Set<string>> {
  const rows = await getDb().selectFrom('inventory').select('item_id').where('player_id', '=', playerId).execute();
  return new Set(rows.map((r) => r.item_id as string));
}

/** Sum of real-money spend this month in rupiah (spend limits for players under 18). */
export async function monthSpendIdr(playerId: string, month: string): Promise<number> {
  const r = await getDb().selectFrom('spend_limits').select('spent_idr').where('player_id', '=', playerId).where('month', '=', month).executeTakeFirst();
  return r ? Number(r.spent_idr) : 0;
}

export async function addMonthSpend(tx: Tx, playerId: string, month: string, idr: number): Promise<void> {
  await sql`insert into spend_limits (player_id, month, spent_idr) values (${playerId}, ${month}, ${idr})
    on conflict (player_id, month) do update set spent_idr = spend_limits.spent_idr + ${idr}`.execute(tx);
}
