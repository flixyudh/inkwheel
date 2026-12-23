import { enqueue } from './queues.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { gemsForDonation, type GameConfig } from '@inkwheel/config';
import { getDb, sql } from '@inkwheel/db';
import { capabilities, loadGateInput } from './gating.js';
import { addMonthSpend, applyEconomy, monthSpendIdr } from './economy.js';
import { CODE_ALPHABET } from './codes.js';
import { env } from './env.js';
import { sendInbox } from './inbox.js';
import { log } from './log.js';
import { toPlayer } from './publish.js';
import { monthKey } from './time.js';

/** Donation order codes: "IW-" plus 6 characters, typed by the donor into the tip message. */
export const ORDER_CODE_RE = /\bIW[-\s]?([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})\b/i;

export function newOrderCode(): string {
  let c = '';
  for (let i = 0; i < 6; i++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return `IW-${c}`;
}

export function findOrderCode(message: string | null | undefined): string | null {
  const m = ORDER_CODE_RE.exec(message ?? '');
  return m ? `IW-${m[1]!.toUpperCase()}` : null;
}

/**
 * Saweria webhook signature, as implemented by the saweria-webhook-express package:
 * hex HMAC-SHA256(stream key, version + id + amount_raw + donator_name + donator_email).
 * Not from an official Saweria document: confirm with a real test donation before launch.
 */
export function verifySaweriaSignature(header: string | undefined, body: Record<string, unknown>, key = env.saweria.streamKey): boolean {
  if (!header || !key) return false;
  const data = ['version', 'id', 'amount_raw', 'donator_name', 'donator_email'].map((k) => String(body[k] ?? '')).join('');
  const mine = createHmac('sha256', key).update(data).digest('hex');
  return header.length === mine.length && timingSafeEqual(Buffer.from(header), Buffer.from(mine));
}

export interface IncomingDonation {
  provider: 'saweria' | 'trakteer' | 'sociabuzz';
  providerRef: string;
  amountIdr: number;
  donorName: string | null;
  message: string | null;
  raw: unknown;
}

export type DonationOutcome = { status: 'granted'; orderId: string; gems: number; playerId: string } | { status: 'unmatched' | 'held' | 'duplicate' | 'too_small'; orderId: string | null; reason?: string };

/**
 * Turns a tip into gems: finds the order code in the message, checks the player may buy
 * (consent permission and monthly cap for under-18s), takes the cut and grants
 * floor(amount x (100 - cut)% / rupiahPerGem) gems. Unknown codes go to the admin review list.
 */
export async function processDonation(d: IncomingDonation, cfg: GameConfig): Promise<DonationOutcome> {
  const db = getDb();
  const dup = await db.selectFrom('orders').select(['id', 'status']).where('provider_ref', '=', `${d.provider}:${d.providerRef}`).executeTakeFirst();
  if (dup) return { status: 'duplicate', orderId: dup.id as string };
  const code = findOrderCode(d.message);
  const gems = gemsForDonation(cfg, d.amountIdr);
  const base = {
    provider: d.provider,
    provider_ref: `${d.provider}:${d.providerRef}`,
    amount_minor: d.amountIdr * 100,
    currency: 'IDR',
    product_id: 'donation',
    donor_name: d.donorName?.slice(0, 80) ?? null,
    message: d.message?.slice(0, 500) ?? null,
    raw: JSON.stringify(d.raw),
  };
  const insert = async (status: string, extra: Record<string, unknown>) =>
    (await db.insertInto('orders').values({ ...base, status, ...extra }).returning('id').executeTakeFirstOrThrow()).id as string;

  if (d.amountIdr < cfg.monetization.donations.minDonationIdr || gems <= 0) {
    const id = await insert('held', { hold_reason: 'below_minimum', gems: 0 });
    return { status: 'too_small', orderId: id };
  }
  if (!code) {
    const id = await insert('unmatched', { gems, hold_reason: 'no_code' });
    return { status: 'unmatched', orderId: id, reason: 'no_code' };
  }
  const oc = await db.selectFrom('order_codes').selectAll().where('code', '=', code).executeTakeFirst();
  if (!oc) {
    const id = await insert('unmatched', { gems, hold_reason: 'unknown_code' });
    return { status: 'unmatched', orderId: id, reason: 'unknown_code' };
  }
  const playerId = oc.player_id as string;
  // An expired code is still the player's; it is honoured but noted.
  const gate = capabilities(await loadGateInput(playerId), cfg);
  const month = monthKey();
  if (!gate.purchases) {
    const id = await insert('held', { gems, player_id: playerId, hold_reason: gate.limitedMode ? 'consent_pending' : 'parent_purchases_off' });
    await notifyHeld(playerId, id, gems, d.amountIdr);
    return { status: 'held', orderId: id, reason: 'purchases_not_allowed' };
  }
  if (gate.monthlySpendCapIdr !== null) {
    const spent = await monthSpendIdr(playerId, month);
    if (spent + d.amountIdr > gate.monthlySpendCapIdr) {
      const id = await insert('held', { gems, player_id: playerId, hold_reason: 'monthly_limit' });
      await notifyHeld(playerId, id, gems, d.amountIdr);
      return { status: 'held', orderId: id, reason: 'monthly_limit' };
    }
  }
  const orderId = await db.transaction().execute(async (tx) => {
    const row = await tx
      .insertInto('orders')
      .values({ ...base, status: 'granted', gems, player_id: playerId, granted_at: new Date(), hold_reason: new Date(oc.expires_at as Date) < new Date() ? 'code_expired_honoured' : null })
      .returning('id')
      .executeTakeFirstOrThrow();
    const id = row.id as string;
    await applyEconomy({ playerId, idempotencyKey: `order:${id}`, reason: 'donation', ref: id, currency: { gems } }, cfg, tx);
    await tx.updateTable('order_codes').set({ used_at: sql`coalesce(used_at, now())` }).where('code', '=', code).execute();
    await tx.updateTable('players').set({ is_payer: true }).where('id', '=', playerId).execute();
    await addMonthSpend(tx, playerId, month, d.amountIdr);
    await sendInbox(
      { playerId, type: 'receipt', titleKey: 'inbox.receipt.title', bodyKey: 'inbox.receipt.donation', params: { gems, amountIdr: d.amountIdr, provider: d.provider, orderId: id } },
      tx,
    );
    return id;
  });
  void toPlayer(playerId, { t: 'order.granted', d: { orderId, gems, amountIdr: d.amountIdr } });
  await emailReceipt(playerId, orderId, gems, d.amountIdr);
  log.info({ orderId, playerId, gems, amountIdr: d.amountIdr }, 'donation granted');
  return { status: 'granted', orderId, gems, playerId };
}

/** Emails a receipt to a signed-in player (guests cannot buy, so every buyer has an email). */
async function emailReceipt(playerId: string, orderId: string, gems: number, amountIdr: number): Promise<void> {
  const db = getDb();
  const p = await db
    .selectFrom('players')
    .leftJoin('user', 'user.id', 'players.auth_user_id')
    .select(['players.language', 'user.email', 'user.isAnonymous'])
    .where('players.id', '=', playerId)
    .executeTakeFirst();
  if (!p?.email || p.isAnonymous || String(p.email).endsWith('@guest.inkwheel.invalid')) return;
  await enqueue('email', 'send', { to: p.email, template: 'receipt', language: p.language, data: { orderId, gems, amountIdr }, playerId }).catch((err: Error) => log.warn({ err: err.message }, 'receipt email not queued'));
}

async function notifyHeld(playerId: string, orderId: string, gems: number, amountIdr: number): Promise<void> {
  await sendInbox({ playerId, type: 'receipt', titleKey: 'inbox.order_held.title', bodyKey: 'inbox.order_held.body', params: { gems, amountIdr, orderId } });
  void toPlayer(playerId, { t: 'order.failed', d: { orderId, reason: 'held' } });
}

/** Admin: grant a held or unmatched order to a player (after review). */
export async function grantOrderManually(orderId: string, playerId: string, cfg: GameConfig, staffId: string): Promise<number> {
  const db = getDb();
  return db.transaction().execute(async (tx) => {
    const o = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirstOrThrow();
    if (o.status === 'granted') return Number(o.gems);
    const amountIdr = Math.round(Number(o.amount_minor) / 100);
    const gems = Number(o.gems) || gemsForDonation(cfg, amountIdr);
    await applyEconomy({ playerId, idempotencyKey: `order:${orderId}`, reason: 'donation', ref: orderId, currency: { gems } }, cfg, tx);
    await tx.updateTable('orders').set({ status: 'granted', gems, player_id: playerId, granted_at: new Date(), hold_reason: `manual:${staffId}` }).where('id', '=', orderId).execute();
    await tx.updateTable('players').set({ is_payer: true }).where('id', '=', playerId).execute();
    await addMonthSpend(tx, playerId, monthKey(), amountIdr);
    await sendInbox({ playerId, type: 'receipt', titleKey: 'inbox.receipt.title', bodyKey: 'inbox.receipt.donation', params: { gems, amountIdr, provider: o.provider, orderId } }, tx);
    void toPlayer(playerId, { t: 'order.granted', d: { orderId, gems, amountIdr } });
    return gems;
  }).then(async (g) => {
    await emailReceipt(playerId, orderId, g, Math.round(Number((await db.selectFrom('orders').select('amount_minor').where('id', '=', orderId).executeTakeFirstOrThrow()).amount_minor) / 100));
    return g;
  });
}
