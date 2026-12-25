import { ITEMS, ITEMS_BY_ID, type CatalogItem } from '@inkwheel/catalog';
import {
  catalogItems,
  dailyShop,
  priceOf,
  activeConfig,
  addPassXp,
  addXp,
  applyEconomy,
  capabilities,
  claimMission,
  currentSeason,
  ensureMissions,
  env,
  getLoadout,
  getWallet,
  listMissions,
  loadGateInput,
  localDate,
  log,
  monthSpendIdr,
  monthKey,
  newOrderCode,
  nextLocalMidnight,
  ownedItems,
  passTierFor,
  processDonation,
  rerollMission,
  rollChest,
  rollGacha,
  token,
  verifySaweriaSignature,
  localWeekStart,
  pushBadges,
} from '@inkwheel/core';
import type { GameConfig } from '@inkwheel/config';
import { getDb, sql } from '@inkwheel/db';
import {
  AdCompleteBody,
  AdStartBody,
  DonationCodeBody,
  LoadoutBody,
  PassClaimBody,
  PassSkipBody,
  ShopBuyBody,
  type CatalogResponse,
  type DonationCode,
  type InventoryEntry,
  type MissionsResponse,
  type PassResponse,
  type PassTier,
  type RewardBundle,
  type ShopResponse,
} from '@inkwheel/proto';
import { Prng, hashString } from '@inkwheel/sim';
import type { FastifyInstance } from 'fastify';
import { ctx, fail, type Ctx } from '../http.js';

async function playerBasics(id: string) {
  return getDb().selectFrom('players').select(['time_zone', 'level', 'races_total', 'no_ads', 'auth_user_id', 'age_band', 'created_at']).where('id', '=', id).executeTakeFirstOrThrow();
}

async function isGuest(c: Ctx): Promise<boolean> {
  if (c.isAnonymous) return true;
  const n = await getDb().selectFrom('account').select('id').where('userId', '=', c.authUserId).where('providerId', '<>', 'anonymous').executeTakeFirst();
  return !n;
}

export async function economyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/v1/catalog', { config: { public: true, rate: 'read' } }, async (req, reply): Promise<CatalogResponse | void> => {
    const { config, version } = await activeConfig();
    const items = await catalogItems();
    const etag = `"cat-${version}-${items.length}"`;
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    reply.header('etag', etag).header('cache-control', 'public, max-age=300');
    const sets: Record<string, string[]> = {};
    for (const i of items) if (i.set) (sets[i.set] ??= []).push(i.id);
    return {
      version: etag,
      sets,
      items: items.map((i) => ({ id: i.id, slot: i.slot, rarity: i.rarity, set: i.set, sources: i.sources, ...priceOf(i, config), season: i.season, assets: i.assets, name: i.name, hidden: i.hidden })),
    };
  });

  app.get('/v1/inventory', async (req): Promise<{ items: InventoryEntry[] }> => {
    const c = ctx(req);
    const rows = await getDb().selectFrom('inventory').selectAll().where('player_id', '=', c.playerId).orderBy('acquired_at', 'desc').execute();
    return { items: rows.map((r) => ({ itemId: r.item_id as string, source: r.source as string, isNew: !!r.is_new, acquiredAt: new Date(r.acquired_at as Date).toISOString() })) };
  });

  app.post('/v1/inventory/seen', async (req) => {
    const c = ctx(req);
    await getDb().updateTable('inventory').set({ is_new: false }).where('player_id', '=', c.playerId).where('is_new', '=', true).execute();
    void pushBadges(c.playerId);
    return { ok: true };
  });

  app.put('/v1/loadout', { schema: { body: LoadoutBody } }, async (req) => {
    const c = ctx(req);
    const b = req.body as Record<string, string | string[] | undefined>;
    const owned = await ownedItems(c.playerId);
    const set: Record<string, unknown> = {};
    for (const slot of ['rider', 'vehicle', 'ink', 'trail', 'burst', 'pose', 'frame', 'banner']) {
      const v = b[slot] as string | undefined;
      if (v === undefined) continue;
      const it = ITEMS_BY_ID.get(v);
      if (!it || it.slot !== slot) fail(400, 'VALIDATION', `${v} is not a ${slot}`);
      if (!owned.has(v)) fail(403, 'NOT_OWNED');
      set[slot] = v;
    }
    if (b.emotes) {
      const em = b.emotes as string[];
      if (new Set(em).size !== em.length) fail(400, 'VALIDATION', 'duplicate emotes');
      for (const e of em) {
        if (ITEMS_BY_ID.get(e)?.slot !== 'emote') fail(400, 'VALIDATION', `${e} is not an emote`);
        if (!owned.has(e)) fail(403, 'NOT_OWNED');
      }
      set.emotes = em;
    }
    if (Object.keys(set).length) {
      await getDb().insertInto('loadouts').values({ player_id: c.playerId, ...set }).onConflict((oc) => oc.column('player_id').doUpdateSet(set)).execute();
    }
    return getLoadout(c.playerId);
  });

  app.get('/v1/shop', async (req): Promise<ShopResponse> => {
    const c = ctx(req);
    const p = await playerBasics(c.playerId);
    const tz = p.time_zone as string;
    const day = localDate(tz);
    const owned = await ownedItems(c.playerId);
    const items = await catalogItems();
    const daily = dailyShop(c.playerId, day, items, new Set(), c.cfg).map((i) => ({ itemId: i.id, ...priceOf(i, c.cfg), owned: owned.has(i.id) }));
    const now = new Date();
    const offers = await getDb().selectFrom('featured_offers').selectAll().where('starts_at', '<=', now).where('ends_at', '>', now).where('hidden', '=', false).execute();
    const limits = await getDb().selectFrom('purchase_limits').selectAll().where('player_id', '=', c.playerId).execute();
    const bought = new Map(limits.map((l) => [l.offer_id as string, Number(l.count)]));
    const gate = capabilities(await loadGateInput(c.playerId), c.cfg);
    const sp = c.cfg.economy.starterPack;
    let starter: ShopResponse['gems']['starter'] = null;
    if (sp.enabled && Number(p.races_total) >= sp.showAfterRace) {
      const startedAt = await starterWindowStart(c.playerId);
      const until = new Date(startedAt.getTime() + sp.hoursAvailable * 3600_000);
      const has = (bought.get('starter') ?? 0) > 0;
      if (has || until > now) starter = { gems: sp.gems, coins: sp.coins, item: sp.item, availableUntil: has ? null : until.toISOString(), bought: has };
    }
    const pity = new Map((await getDb().selectFrom('gacha_pity').select(['kind', 'opens']).where('player_id', '=', c.playerId).execute()).map((r) => [r.kind as string, Number(r.opens)]));
    const ds = await getDb().selectFrom('daily_state').select(['shop_free_coins']).where('player_id', '=', c.playerId).where('day', '=', day).executeTakeFirst();
    const ev = await getDb().selectFrom('events_live').selectAll().where('starts_at', '<=', now).where('ends_at', '>', now).where('status', '!=', 'cancelled').orderBy('starts_at').executeTakeFirst();
    const wallet = await getWallet(c.playerId);
    const providers = c.cfg.monetization.donations.providers.map((id) => ({ id, pageUrl: (c.cfg.monetization.donations.pageUrls as Record<string, string>)[id] || (id === 'saweria' ? env.saweria.pageUrl : '') }));
    return {
      daily,
      refreshAt: nextLocalMidnight(tz).toISOString(),
      featured: offers.map((o) => ({
        id: o.id as string,
        name: (typeof o.name === 'string' ? JSON.parse(o.name) : o.name) as Record<string, string>,
        items: o.items as string[],
        gemPrice: Number(o.gem_price),
        endsAt: new Date(o.ends_at as Date).toISOString(),
        bought: bought.get(o.id as string) ?? 0,
        limit: Number(o.per_player_limit),
      })),
      gems: { goldPass: c.cfg.pass.goldPassGems, goldPassPlus: c.cfg.pass.goldPassPlus10Gems, noAds: c.cfg.economy.noAdsGems, starter: gate.popupOffers || starter?.bought ? starter : null },
      donation: {
        enabled: c.cfg.monetization.donations.enabled && c.cfg.client.switches.realMoneyPurchases,
        providers,
        cutPercent: c.cfg.monetization.donations.cutPercent,
        rupiahPerGem: c.cfg.monetization.donations.rupiahPerGem,
        minIdr: c.cfg.monetization.donations.minDonationIdr,
      },
      chests: {
        enabled: c.cfg.economy.gacha.enabled,
        kinds: (['regular', 'premium'] as const).map((kind) => {
          const def = c.cfg.economy.gacha[kind];
          return { kind, currency: kind === 'premium' ? ('gems' as const) : ('coins' as const), price: def.price, tenPrice: def.tenPrice, odds: def.odds, tenMin: def.tenMin, pity: def.pity, opens: Number(pity.get(kind) ?? 0), available: kind === 'premium' ? gate.gemChests : true };
        }),
      },
      freeCoins: {
        left: c.cfg.monetization.ads.enabled && c.cfg.monetization.ads.rewarded.enabled ? Math.max(0, c.cfg.monetization.ads.rewarded.shopFreeCoinsPerDay - Number(ds?.shop_free_coins ?? 0)) : 0,
        amount: c.cfg.monetization.ads.rewarded.shopFreeCoins,
      },
      event: ev
        ? {
            id: ev.id as string,
            tickets: wallet.eventTickets[ev.id as string] ?? 0,
            items: ((typeof ev.shop === 'string' ? JSON.parse(ev.shop) : ev.shop) as { itemId: string; price: number }[]).map((s) => ({ ...s, owned: owned.has(s.itemId) })),
          }
        : null,
    };
  });

  app.post('/v1/shop/buy', { config: { idempotent: true }, schema: { body: ShopBuyBody } }, async (req) => {
    const c = ctx(req);
    if (!c.cfg.client.switches.shopPurchases) fail(503, 'FEATURE_OFF');
    const b = req.body as { kind: string; id?: string; count?: 1 | 10; currency?: 'coins' | 'gems' | 'tickets' };
    const key = `shop:${c.playerId}:${req.headers['idempotency-key']}`;
    const db = getDb();
    const p = await playerBasics(c.playerId);
    const gems = (n: number) => ({ gems: -n });
    switch (b.kind) {
      case 'item': {
        const items = await catalogItems();
        const item = items.find((i) => i.id === b.id);
        if (!item || item.hidden) fail(404, 'NOT_FOUND');
        const today = dailyShop(c.playerId, localDate(p.time_zone as string), items, new Set(), c.cfg);
        if (!today.some((i) => i.id === item.id)) fail(409, 'CONFLICT', 'not in today’s shop');
        if ((await ownedItems(c.playerId)).has(item.id)) fail(409, 'ALREADY_OWNED');
        const pr = priceOf(item, c.cfg);
        const cur = b.currency ?? (pr.coinPrice ? 'coins' : 'gems');
        const price = cur === 'coins' ? pr.coinPrice : pr.gemPrice;
        if (!price) fail(400, 'VALIDATION', `cannot buy with ${cur}`);
        return applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'shop_buy', ref: item.id, currency: cur === 'coins' ? { coins: -price } : gems(price), items: [{ itemId: item.id, source: 'shop' }] }, c.cfg);
      }
      case 'offer': {
        const o = await db.selectFrom('featured_offers').selectAll().where('id', '=', b.id ?? '').executeTakeFirst();
        const now = new Date();
        if (!o || new Date(o.starts_at as Date) > now || new Date(o.ends_at as Date) <= now || o.hidden) fail(404, 'NOT_FOUND');
        return db.transaction().execute(async (tx) => {
          const lim = await tx.selectFrom('purchase_limits').select('count').where('player_id', '=', c.playerId).where('offer_id', '=', o.id).forUpdate().executeTakeFirst();
          if (Number(lim?.count ?? 0) >= Number(o.per_player_limit)) fail(409, 'LIMIT_REACHED');
          const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'shop_buy', ref: o.id as string, currency: gems(Number(o.gem_price)), items: (o.items as string[]).map((itemId) => ({ itemId, source: 'featured' })) }, c.cfg, tx);
          await sql`insert into purchase_limits (player_id, offer_id, count) values (${c.playerId}, ${o.id}, 1) on conflict (player_id, offer_id) do update set count = purchase_limits.count + 1`.execute(tx);
          return r;
        });
      }
      case 'gold_pass':
      case 'gold_pass_plus': {
        const s = await currentSeason(c.cfg);
        const plus = b.kind === 'gold_pass_plus';
        return db.transaction().execute(async (tx) => {
          await sql`insert into pass_progress (player_id, season_id) values (${c.playerId}, ${s.id}) on conflict do nothing`.execute(tx);
          const pp = await tx.selectFrom('pass_progress').select('gold').where('player_id', '=', c.playerId).where('season_id', '=', s.id).forUpdate().executeTakeFirstOrThrow();
          if (pp.gold) fail(409, 'ALREADY_OWNED');
          const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'pass', ref: `season:${s.number}`, currency: gems(plus ? c.cfg.pass.goldPassPlus10Gems : c.cfg.pass.goldPassGems) }, c.cfg, tx);
          await tx
            .updateTable('pass_progress')
            .set({ gold: true, pass_xp: plus ? sql`pass_xp + ${10 * c.cfg.pass.xpPerTier}` : sql`pass_xp` })
            .where('player_id', '=', c.playerId)
            .where('season_id', '=', s.id)
            .execute();
          return r;
        });
      }
      case 'no_ads': {
        if (p.no_ads) fail(409, 'ALREADY_OWNED');
        return db.transaction().execute(async (tx) => {
          const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'shop_buy', ref: 'no_ads', currency: gems(c.cfg.economy.noAdsGems) }, c.cfg, tx);
          await tx.updateTable('players').set({ no_ads: true }).where('id', '=', c.playerId).execute();
          return r;
        });
      }
      case 'starter': {
        const sp = c.cfg.economy.starterPack;
        if (!sp.enabled || Number(p.races_total) < sp.showAfterRace) fail(409, 'NOT_READY');
        const until = new Date((await starterWindowStart(c.playerId)).getTime() + sp.hoursAvailable * 3600_000);
        if (until < new Date()) fail(410, 'REWARD_EXPIRED');
        return db.transaction().execute(async (tx) => {
          const lim = await tx.selectFrom('purchase_limits').select('count').where('player_id', '=', c.playerId).where('offer_id', '=', 'starter').forUpdate().executeTakeFirst();
          if (Number(lim?.count ?? 0) >= 1) fail(409, 'ALREADY_OWNED');
          const r = await applyEconomy(
            { playerId: c.playerId, idempotencyKey: key, reason: 'starter', ref: 'starter', currency: { gems: -sp.gems, coins: sp.coins }, items: ITEMS_BY_ID.has(sp.item) ? [{ itemId: sp.item, source: 'featured' }] : [] },
            c.cfg,
            tx,
          );
          await sql`insert into purchase_limits (player_id, offer_id, count) values (${c.playerId}, 'starter', 1) on conflict (player_id, offer_id) do update set count = 1`.execute(tx);
          return r;
        });
      }
      case 'chest_regular':
      case 'chest_premium': {
        const kind = b.kind === 'chest_premium' ? 'premium' : 'regular';
        const g = c.cfg.economy.gacha;
        if (!g.enabled) fail(503, 'FEATURE_OFF');
        if (kind === 'premium' && !capabilities(await loadGateInput(c.playerId), c.cfg).gemChests) fail(403, 'FORBIDDEN', 'premium chests are not available for this account');
        const count = b.count === 10 ? 10 : 1;
        const def = g[kind];
        const price = count === 10 ? def.tenPrice : def.price;
        return db.transaction().execute(async (tx) => {
          await sql`insert into gacha_pity (player_id, kind) values (${c.playerId}, ${kind}) on conflict do nothing`.execute(tx);
          const row = await tx.selectFrom('gacha_pity').select('opens').where('player_id', '=', c.playerId).where('kind', '=', kind).forUpdate().executeTakeFirstOrThrow();
          const owned = new Set((await tx.selectFrom('inventory').select('item_id').where('player_id', '=', c.playerId).execute()).map((r) => r.item_id as string));
          const roll = rollGacha(c.cfg, kind, count, owned, Number(row.opens));
          const r = await applyEconomy(
            { playerId: c.playerId, idempotencyKey: key, reason: 'shop_buy', ref: `chest_${kind}_x${count}`, currency: kind === 'premium' ? gems(price) : { coins: -price }, items: roll.items.map((itemId) => ({ itemId, source: 'chest' })) },
            c.cfg,
            tx,
          );
          if (r.repeated) return { ...r, pulls: [...r.itemsGranted, ...r.duplicates] };
          await tx.updateTable('gacha_pity').set({ opens: roll.opens, updated_at: new Date() }).where('player_id', '=', c.playerId).where('kind', '=', kind).execute();
          return { ...r, pulls: roll.items };
        });
      }
      case 'event_item': {
        const now = new Date();
        const ev = await db.selectFrom('events_live').selectAll().where('starts_at', '<=', now).where('ends_at', '>', new Date(now.getTime() - 3 * 86400_000)).orderBy('starts_at', 'desc').executeTakeFirst();
        if (!ev) fail(404, 'NOT_FOUND');
        const entry = ((typeof ev.shop === 'string' ? JSON.parse(ev.shop) : ev.shop) as { itemId: string; price: number }[]).find((s) => s.itemId === b.id);
        if (!entry) fail(404, 'NOT_FOUND');
        return applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'event', ref: ev.id as string, currency: { eventTickets: { [ev.id as string]: -entry.price } }, items: [{ itemId: entry.itemId, source: 'event' }] }, c.cfg);
      }
    }
    fail(400, 'VALIDATION');
  });

  // Real money: a donation order code for Saweria (Rp1,000 = 7 gems after the 30% cut).
  app.post('/v1/orders', { config: { idempotent: true }, schema: { body: DonationCodeBody } }, async (req): Promise<DonationCode> => {
    const c = ctx(req);
    const { provider } = req.body as { provider: 'saweria' | 'trakteer' | 'sociabuzz' };
    const d = c.cfg.monetization.donations;
    if (!d.enabled || !c.cfg.client.switches.realMoneyPurchases || !d.providers.includes(provider)) fail(503, 'FEATURE_OFF');
    if (await isGuest(c)) fail(403, 'PURCHASE_NEEDS_ACCOUNT');
    const gate = capabilities(await loadGateInput(c.playerId), c.cfg);
    if (!gate.purchases) fail(403, gate.limitedMode ? 'CONSENT_PENDING' : 'PURCHASE_PARENT_OFF');
    if (gate.monthlySpendCapIdr !== null && (await monthSpendIdr(c.playerId, monthKey())) >= gate.monthlySpendCapIdr) fail(409, 'PURCHASE_LIMIT');
    const db = getDb();
    const now = new Date();
    const existing = await db.selectFrom('order_codes').selectAll().where('player_id', '=', c.playerId).where('provider', '=', provider).where('expires_at', '>', now).orderBy('created_at', 'desc').executeTakeFirst();
    let code = existing?.code as string | undefined;
    let expires = existing ? new Date(existing.expires_at as Date) : new Date(now.getTime() + d.orderCodeTtlHours * 3600_000);
    if (!code) {
      for (let i = 0; i < 10 && !code; i++) {
        const cand = newOrderCode();
        const ins = await db.insertInto('order_codes').values({ code: cand, player_id: c.playerId, provider, expires_at: expires }).onConflict((oc) => oc.column('code').doNothing()).returning('code').executeTakeFirst();
        if (ins) code = cand;
      }
      if (!code) fail(500, 'UNKNOWN');
    }
    const pageUrl = (d.pageUrls as Record<string, string>)[provider] || (provider === 'saweria' ? env.saweria.pageUrl : '');
    return { code, provider, pageUrl, expiresAt: expires.toISOString(), gemsPer1000: Math.floor((1000 * (100 - d.cutPercent)) / 100 / d.rupiahPerGem), minIdr: d.minDonationIdr };
  });

  app.get('/v1/orders', async (req) => {
    const c = ctx(req);
    const rows = await getDb().selectFrom('orders').select(['id', 'provider', 'amount_minor', 'currency', 'gems', 'status', 'created_at', 'granted_at']).where('player_id', '=', c.playerId).orderBy('created_at', 'desc').limit(50).execute();
    return { items: rows.map((o) => ({ id: o.id, provider: o.provider, amountIdr: Math.round(Number(o.amount_minor) / 100), gems: Number(o.gems), status: o.status, createdAt: new Date(o.created_at as Date).toISOString(), grantedAt: o.granted_at ? new Date(o.granted_at as Date).toISOString() : null })) };
  });

  app.get('/v1/orders/:id', async (req) => {
    const c = ctx(req);
    const o = await getDb().selectFrom('orders').select(['id', 'status', 'gems', 'amount_minor', 'hold_reason']).where('id', '=', (req.params as { id: string }).id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!o) fail(404, 'NOT_FOUND');
    return { id: o.id, status: o.status, gems: Number(o.gems), amountIdr: Math.round(Number(o.amount_minor) / 100), holdReason: o.hold_reason };
  });

  app.post('/v1/webhooks/saweria', { config: { public: true } }, async (req, reply) => {
    const body = req.body as Record<string, unknown>;
    if (!verifySaweriaSignature(req.headers['saweria-callback-signature'] as string | undefined, body)) {
      log.warn('Saweria webhook with a bad or missing signature');
      return reply.status(401).send({ ok: false });
    }
    if (body.type && body.type !== 'donation') return { ok: true, ignored: true };
    const { config } = await activeConfig();
    const amount = Number(body.amount_raw);
    if (!Number.isFinite(amount) || amount <= 0) return reply.status(400).send({ ok: false });
    const res = await processDonation(
      { provider: 'saweria', providerRef: String(body.id), amountIdr: Math.floor(amount), donorName: (body.donator_name as string) ?? null, message: (body.message as string) ?? null, raw: { ...body, donator_email: undefined } },
      config,
    );
    return { ok: true, status: res.status };
  });

  // Rewarded ads: a one-use token before the ad, redeemed after the ad's completed callback.
  app.post('/v1/ads/reward/start', { schema: { body: AdStartBody } }, async (req) => {
    const c = ctx(req);
    const ads = c.cfg.monetization.ads;
    const { placement } = req.body as { placement: string };
    if (!ads.enabled || !ads.rewarded.enabled || !c.cfg.client.switches.rewardedAds || !ads.rewarded.placements.includes(placement)) fail(409, 'AD_NOT_AVAILABLE');
    const p = await playerBasics(c.playerId);
    const ds = await getDb().selectFrom('daily_state').select('ad_rewards').where('player_id', '=', c.playerId).where('day', '=', localDate(p.time_zone as string)).executeTakeFirst();
    if (Number(ds?.ad_rewards ?? 0) >= ads.rewarded.dailyCap) fail(409, 'LIMIT_REACHED');
    const t = token(18);
    await getDb().insertInto('ad_reward_tokens').values({ token: t, player_id: c.playerId, placement }).execute();
    return { token: t };
  });

  app.post('/v1/ads/reward/complete', { config: { idempotent: true }, schema: { body: AdCompleteBody } }, async (req) => {
    const c = ctx(req);
    const { token: t, ref } = req.body as { token: string; ref?: string };
    const db = getDb();
    const p = await playerBasics(c.playerId);
    const day = localDate(p.time_zone as string);
    return db.transaction().execute(async (tx) => {
      const row = await tx.selectFrom('ad_reward_tokens').selectAll().where('token', '=', t).where('player_id', '=', c.playerId).forUpdate().executeTakeFirst();
      if (!row) fail(404, 'NOT_FOUND');
      if (row.used_at) fail(409, 'ALREADY_CLAIMED');
      if (Date.now() - new Date(row.created_at as Date).getTime() > 10 * 60_000) fail(410, 'REWARD_EXPIRED');
      await tx.updateTable('ad_reward_tokens').set({ used_at: new Date() }).where('token', '=', t).execute();
      await sql`insert into daily_state (player_id, day, ad_rewards) values (${c.playerId}, ${day}, 1)
        on conflict (player_id, day) do update set ad_rewards = daily_state.ad_rewards + 1`.execute(tx);
      const key = `ad:${t}`;
      switch (row.placement) {
        case 'double_race_coins': {
          if (!ref) fail(400, 'VALIDATION', 'race id required');
          const done = await tx.selectFrom('economy_changes').select('result').where('idempotency_key', '=', `race:${ref}:${c.playerId}`).executeTakeFirst();
          if (!done) fail(404, 'NOT_FOUND');
          const dup = await tx.selectFrom('economy_changes').select('idempotency_key').where('idempotency_key', '=', `double:${ref}:${c.playerId}`).executeTakeFirst();
          if (dup) fail(409, 'ALREADY_CLAIMED');
          const led = await tx.selectFrom('ledger').select(['delta']).where('player_id', '=', c.playerId).where('ref', '=', ref).where('reason', '=', 'race_reward').where('currency', '=', 'coins').executeTakeFirst();
          const coins = Number(led?.delta ?? 0);
          return applyEconomy({ playerId: c.playerId, idempotencyKey: `double:${ref}:${c.playerId}`, reason: 'ad_reward', ref, currency: { coins } }, c.cfg, tx);
        }
        case 'shop_free_coins': {
          const ds = await tx.selectFrom('daily_state').select('shop_free_coins').where('player_id', '=', c.playerId).where('day', '=', day).executeTakeFirst();
          if (Number(ds?.shop_free_coins ?? 0) >= c.cfg.monetization.ads.rewarded.shopFreeCoinsPerDay) fail(409, 'LIMIT_REACHED');
          await tx.updateTable('daily_state').set({ shop_free_coins: sql`shop_free_coins + 1` }).where('player_id', '=', c.playerId).where('day', '=', day).execute();
          return applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'ad_reward', currency: { coins: c.cfg.monetization.ads.rewarded.shopFreeCoins } }, c.cfg, tx);
        }
        case 'mission_reroll': {
          if (!ref) fail(400, 'VALIDATION', 'mission id required');
          const ds = await tx.selectFrom('daily_state').select('ad_rerolls_used').where('player_id', '=', c.playerId).where('day', '=', day).executeTakeFirst();
          if (Number(ds?.ad_rerolls_used ?? 0) >= c.cfg.missions.adRerollsPerDay) fail(409, 'LIMIT_REACHED');
          await rerollMission(tx, c.playerId, ref, Number(p.level));
          await tx.updateTable('daily_state').set({ ad_rerolls_used: sql`ad_rerolls_used + 1` }).where('player_id', '=', c.playerId).where('day', '=', day).execute();
          return { ok: true, wallet: await getWallet(c.playerId) };
        }
        case 'daily_chest_bonus': {
          const chest = rollChest(c.cfg, 'daily', await ownedItems(c.playerId));
          return applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason: 'ad_reward', currency: { coins: chest.coins }, items: chest.items.map((i) => ({ itemId: i, source: 'chest' })) }, c.cfg, tx);
        }
      }
      fail(400, 'VALIDATION');
    });
  });

  // Missions, daily gift and daily chest.
  app.get('/v1/missions', async (req): Promise<MissionsResponse> => {
    const c = ctx(req);
    const p = await playerBasics(c.playerId);
    const tz = p.time_zone as string;
    await ensureMissions(c.playerId, tz, Number(p.level), c.cfg);
    const m = await listMissions(c.playerId, tz, c.cfg);
    const day = localDate(tz);
    const ds = await getDb().selectFrom('daily_state').selectAll().where('player_id', '=', c.playerId).where('day', '=', day).executeTakeFirst();
    const weekStart = new Date(`${localWeekStart(tz)}T00:00:00Z`);
    return {
      ...m,
      dailyResetAt: nextLocalMidnight(tz).toISOString(),
      weeklyResetAt: new Date(weekStart.getTime() + 7 * 86400_000).toISOString(),
      rerollsLeft: Math.max(0, c.cfg.missions.freeRerollsPerDay - Number(ds?.rerolls_used ?? 0)),
      adRerollsLeft: c.cfg.monetization.ads.enabled ? Math.max(0, c.cfg.missions.adRerollsPerDay - Number(ds?.ad_rerolls_used ?? 0)) : 0,
      dailyChest: { ready: m.daily.length > 0 && m.daily.every((x) => x.claimed), claimed: !!ds?.chest_claimed },
      dailyGift: { claimed: !!ds?.gift_claimed, coins: c.cfg.rewards.dailyGiftCoins },
    };
  });

  app.post('/v1/missions/:id/claim', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const p = await playerBasics(c.playerId);
    return getDb().transaction().execute(async (tx) => {
      const rw = await claimMission(tx, c.playerId, id, p.time_zone as string, c.cfg);
      const xp = await addXp(tx, c.playerId, rw.xp, c.cfg);
      await addPassXp(tx, c.playerId, rw.passXp, c.cfg);
      const clan = await tx.selectFrom('clan_members').select('clan_id').where('player_id', '=', c.playerId).executeTakeFirst();
      if (clan) {
        await sql`update clan_members set weekly_points = weekly_points + ${c.cfg.rewards.clanPointsMission} where player_id = ${c.playerId}`.execute(tx);
        await sql`update clans set points = points + ${c.cfg.rewards.clanPointsMission}, weekly_points = weekly_points + ${c.cfg.rewards.clanPointsMission} where id = ${clan.clan_id}`.execute(tx);
      }
      const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: `mission:${c.playerId}:${id}`, reason: 'mission', ref: id, currency: { coins: rw.coins + xp.coins }, items: xp.items }, c.cfg, tx);
      return { ...r, rewards: rw, levelUp: xp.levelUp };
    });
  });

  app.post('/v1/missions/:id/reroll', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const p = await playerBasics(c.playerId);
    const day = localDate(p.time_zone as string);
    return getDb().transaction().execute(async (tx) => {
      await sql`insert into daily_state (player_id, day) values (${c.playerId}, ${day}) on conflict do nothing`.execute(tx);
      const ds = await tx.selectFrom('daily_state').select('rerolls_used').where('player_id', '=', c.playerId).where('day', '=', day).forUpdate().executeTakeFirstOrThrow();
      const free = Number(ds.rerolls_used) < c.cfg.missions.freeRerollsPerDay;
      await rerollMission(tx, c.playerId, id, Number(p.level));
      await tx.updateTable('daily_state').set({ rerolls_used: sql`rerolls_used + 1` }).where('player_id', '=', c.playerId).where('day', '=', day).execute();
      if (!free) await applyEconomy({ playerId: c.playerId, idempotencyKey: `reroll:${c.playerId}:${req.headers['idempotency-key']}`, reason: 'reroll', ref: id, currency: { coins: -c.cfg.missions.rerollCoinCost } }, c.cfg, tx);
      return { ok: true, charged: free ? 0 : c.cfg.missions.rerollCoinCost };
    });
  });

  app.post('/v1/daily/gift', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const p = await playerBasics(c.playerId);
    const day = localDate(p.time_zone as string);
    return getDb().transaction().execute(async (tx) => {
      await sql`insert into daily_state (player_id, day) values (${c.playerId}, ${day}) on conflict do nothing`.execute(tx);
      const ds = await tx.selectFrom('daily_state').select('gift_claimed').where('player_id', '=', c.playerId).where('day', '=', day).forUpdate().executeTakeFirstOrThrow();
      if (ds.gift_claimed) fail(409, 'ALREADY_CLAIMED');
      await tx.updateTable('daily_state').set({ gift_claimed: true }).where('player_id', '=', c.playerId).where('day', '=', day).execute();
      return applyEconomy({ playerId: c.playerId, idempotencyKey: `gift:${c.playerId}:${day}`, reason: 'daily_gift', currency: { coins: c.cfg.rewards.dailyGiftCoins } }, c.cfg, tx);
    });
  });

  app.post('/v1/daily/chest', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const p = await playerBasics(c.playerId);
    const tz = p.time_zone as string;
    const day = localDate(tz);
    const m = await listMissions(c.playerId, tz, c.cfg);
    if (!m.daily.length || !m.daily.every((x) => x.claimed)) fail(409, 'NOT_READY');
    const owned = await ownedItems(c.playerId);
    return getDb().transaction().execute(async (tx) => {
      await sql`insert into daily_state (player_id, day) values (${c.playerId}, ${day}) on conflict do nothing`.execute(tx);
      const ds = await tx.selectFrom('daily_state').select('chest_claimed').where('player_id', '=', c.playerId).where('day', '=', day).forUpdate().executeTakeFirstOrThrow();
      if (ds.chest_claimed) fail(409, 'ALREADY_CLAIMED');
      await tx.updateTable('daily_state').set({ chest_claimed: true }).where('player_id', '=', c.playerId).where('day', '=', day).execute();
      const chest = rollChest(c.cfg, 'daily', owned);
      const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: `chest:${c.playerId}:${day}`, reason: 'chest', ref: 'daily', currency: { coins: chest.coins }, items: chest.items.map((i) => ({ itemId: i, source: 'chest' })) }, c.cfg, tx);
      return { ...r, chest };
    });
  });

  // Season pass.
  app.get('/v1/pass', async (req): Promise<PassResponse> => {
    const c = ctx(req);
    return passState(c);
  });

  app.post('/v1/pass/claim', { config: { idempotent: true }, schema: { body: PassClaimBody } }, async (req) => {
    const c = ctx(req);
    const b = req.body as { tier?: number; track?: 'free' | 'gold' };
    const s = await currentSeason(c.cfg);
    const tiers = (typeof s.pass === 'string' ? JSON.parse(s.pass) : s.pass) as PassTier[];
    const opens = new Date(new Date(s.starts_at).getTime() + c.cfg.pass.opensOnDay * 86400_000);
    if (opens > new Date()) fail(409, 'PASS_LOCKED');
    const owned = await ownedItems(c.playerId);
    return getDb().transaction().execute(async (tx) => {
      await sql`insert into pass_progress (player_id, season_id) values (${c.playerId}, ${s.id}) on conflict do nothing`.execute(tx);
      const pp = await tx.selectFrom('pass_progress').selectAll().where('player_id', '=', c.playerId).where('season_id', '=', s.id).forUpdate().executeTakeFirstOrThrow();
      const reached = Math.min(c.cfg.pass.tiers, passTierFor(Number(pp.pass_xp), c.cfg).tier);
      const cf = new Set(pp.claimed_free as number[]);
      const cg = new Set(pp.claimed_gold as number[]);
      const todo: { tier: number; track: 'free' | 'gold'; r: RewardBundle }[] = [];
      for (const t of tiers) {
        if (t.tier > reached) break;
        if (b.tier && t.tier !== b.tier) continue;
        if ((!b.track || b.track === 'free') && t.free && !cf.has(t.tier)) todo.push({ tier: t.tier, track: 'free', r: t.free });
        if ((!b.track || b.track === 'gold') && pp.gold && t.gold && !cg.has(t.tier)) todo.push({ tier: t.tier, track: 'gold', r: t.gold });
      }
      // Bonus tiers past the last give coins (GDD: pass overflow).
      if (!todo.length) fail(409, b.tier && b.tier > reached ? 'NOT_READY' : 'ALREADY_CLAIMED');
      let coins = 0;
      let gemsN = 0;
      const items: { itemId: string; source: string }[] = [];
      for (const x of todo) {
        coins += x.r.coins ?? 0;
        gemsN += x.r.gems ?? 0;
        for (const i of x.r.items ?? []) items.push({ itemId: i, source: 'pass' });
        if (x.r.chest) {
          const ch = rollChest(c.cfg, x.r.chest, owned);
          coins += ch.coins;
          for (const i of ch.items) items.push({ itemId: i, source: 'chest' });
        }
        (x.track === 'free' ? cf : cg).add(x.tier);
      }
      await tx.updateTable('pass_progress').set({ claimed_free: [...cf].sort((a, b2) => a - b2), claimed_gold: [...cg].sort((a, b2) => a - b2) }).where('player_id', '=', c.playerId).where('season_id', '=', s.id).execute();
      const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: `pass:${c.playerId}:${req.headers['idempotency-key']}`, reason: 'pass', ref: `season:${s.number}`, currency: { coins, gems: gemsN }, items }, c.cfg, tx);
      return { ...r, claimed: todo.map((x) => ({ tier: x.tier, track: x.track })) };
    });
  });

  app.post('/v1/pass/skip', { config: { idempotent: true }, schema: { body: PassSkipBody } }, async (req) => {
    const c = ctx(req);
    const { tiers: n } = req.body as { tiers: number };
    const s = await currentSeason(c.cfg);
    const week = isoWeekKey();
    return getDb().transaction().execute(async (tx) => {
      await sql`insert into pass_progress (player_id, season_id) values (${c.playerId}, ${s.id}) on conflict do nothing`.execute(tx);
      const pp = await tx.selectFrom('pass_progress').selectAll().where('player_id', '=', c.playerId).where('season_id', '=', s.id).forUpdate().executeTakeFirstOrThrow();
      const used = pp.skips_week === week ? Number(pp.skips_count) : 0;
      if (used + n > c.cfg.pass.skipWeeklyCap) fail(409, 'SKIP_CAP', 'weekly cap', { left: c.cfg.pass.skipWeeklyCap - used });
      const r = await applyEconomy({ playerId: c.playerId, idempotencyKey: `skip:${c.playerId}:${req.headers['idempotency-key']}`, reason: 'pass_skip', ref: `season:${s.number}`, currency: { gems: -n * c.cfg.pass.skipGems } }, c.cfg, tx);
      await tx.updateTable('pass_progress').set({ pass_xp: sql`pass_xp + ${n * c.cfg.pass.xpPerTier}`, skips_week: week, skips_count: used + n }).where('player_id', '=', c.playerId).where('season_id', '=', s.id).execute();
      return r;
    });
  });
}

function isoWeekKey(): string {
  const d = new Date();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const w = Math.ceil(((t.getTime() - y.getTime()) / 86400_000 + 1) / 7);
  return `${t.getUTCFullYear()}W${String(w).padStart(2, '0')}`;
}

/** The starter pack shows for 48 hours from the race that unlocked it. */
async function starterWindowStart(playerId: string): Promise<Date> {
  const db = getDb();
  const row = await db.selectFrom('purchase_limits').select('count').where('player_id', '=', playerId).where('offer_id', '=', 'starter_window').executeTakeFirst();
  if (row) return new Date(Number(row.count) * 1000);
  const now = Math.floor(Date.now() / 1000);
  await db.insertInto('purchase_limits').values({ player_id: playerId, offer_id: 'starter_window', count: now }).onConflict((oc) => oc.columns(['player_id', 'offer_id']).doNothing()).execute();
  const again = await db.selectFrom('purchase_limits').select('count').where('player_id', '=', playerId).where('offer_id', '=', 'starter_window').executeTakeFirstOrThrow();
  return new Date(Number(again.count) * 1000);
}

export async function passState(c: Ctx): Promise<PassResponse> {
  const s = await currentSeason(c.cfg);
  const pp = await getDb().selectFrom('pass_progress').selectAll().where('player_id', '=', c.playerId).where('season_id', '=', s.id).executeTakeFirst();
  const xp = Number(pp?.pass_xp ?? 0);
  const t = passTierFor(xp, c.cfg);
  const opens = new Date(new Date(s.starts_at).getTime() + c.cfg.pass.opensOnDay * 86400_000);
  const week = isoWeekKey();
  const used = pp?.skips_week === week ? Number(pp?.skips_count ?? 0) : 0;
  return {
    seasonId: s.id,
    seasonNumber: s.number,
    theme: s.theme,
    endsAt: new Date(s.ends_at).toISOString(),
    open: opens <= new Date(),
    opensInDays: Math.max(0, Math.ceil((opens.getTime() - Date.now()) / 86400_000)),
    passXp: xp,
    tier: t.tier,
    xpIntoTier: t.into,
    xpPerTier: c.cfg.pass.xpPerTier,
    gold: !!pp?.gold,
    claimedFree: (pp?.claimed_free as number[]) ?? [],
    claimedGold: (pp?.claimed_gold as number[]) ?? [],
    tiers: (typeof s.pass === 'string' ? JSON.parse(s.pass) : s.pass) as PassTier[],
    skipsLeftThisWeek: c.cfg.pass.skipWeeklyCap - used,
    skipGems: c.cfg.pass.skipGems,
    goldPassGems: c.cfg.pass.goldPassGems,
    goldPassPlusGems: c.cfg.pass.goldPassPlus10Gems,
  };
}
