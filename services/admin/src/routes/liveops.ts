import { ITEMS_BY_ID, TRACK_INDEX } from '@inkwheel/catalog';
import { checkConfig, DEFAULT_CONFIG, diffConfig, type GameConfig } from '@inkwheel/config';
import {
  activateConfigVersion,
  activeConfig,
  catalogItems,
  clearMaintenanceCache,
  currentMaintenance,
  dailyShop,
  generatePassTiers,
  localDate,
  matchesAudience,
  mondayOnOrAfter,
  priceOf,
  sendInbox,
  toAll,
  vk,
  type BroadcastAudience,
} from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import type { PassTier } from '@inkwheel/proto';
import type { FastifyInstance } from 'fastify';
import { audit, fail, intParam, reasonOf, requirePerm, staffOf } from '../http.js';
import { can } from '../roles.js';

const REVIEW_HOLD_MS = 60_000;
const DAY = 86400000;
const parse = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

/** Live-ops spec, Season record checker. */
export function checkSeason(s: { number: number; startsAt: Date; endsAt: Date; pass: PassTier[]; rankedPool: string[] }, others: { number: number; starts_at: Date; ends_at: Date }[], now = new Date()): string[] {
  const errors: string[] = [];
  const isMonday = (d: Date) => d.getUTCDay() === 1 && d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
  if (!isMonday(s.startsAt) || !isMonday(s.endsAt)) errors.push('seasons start and end on Mondays at 00:00 UTC');
  if (s.endsAt <= s.startsAt) errors.push('end must be after start');
  if (s.startsAt.getTime() - now.getTime() < 7 * DAY) errors.push('a season must be fully scheduled at least 7 days before it starts');
  if (s.pass.length !== 50) errors.push('the pass needs 50 tiers');
  let freeGems = 0;
  for (const t of s.pass) {
    if (!t.gold) errors.push(`tier ${t.tier} has no Gold reward`);
    freeGems += t.free?.gems ?? 0;
    for (const it of [...(t.free?.items ?? []), ...(t.gold?.items ?? [])]) if (!ITEMS_BY_ID.has(it)) errors.push(`tier ${t.tier}: item ${it} is not in the catalog`);
  }
  if (freeGems !== 300) errors.push(`the free track should total 300 gems (has ${freeGems})`);
  if (s.rankedPool.length !== 15) errors.push('the Ranked pool needs 15 tracks');
  const worlds = new Set(s.rankedPool.map((id) => TRACK_INDEX.find((t) => t.id === id)?.worldId).filter((w) => w !== undefined));
  if (s.rankedPool.some((id) => !TRACK_INDEX.some((t) => t.id === id))) errors.push('the Ranked pool has an unknown track');
  if (worlds.size < 8) errors.push('the Ranked pool needs tracks from at least 8 worlds');
  for (const o of others) {
    if (o.number === s.number) continue;
    const os = new Date(o.starts_at);
    const oe = new Date(o.ends_at);
    if (s.startsAt < oe && os < s.endsAt) errors.push(`dates overlap season ${o.number}`);
  }
  const prev = others.filter((o) => o.number < s.number).sort((a, b) => b.number - a.number)[0];
  if (prev && new Date(prev.ends_at).getTime() !== s.startsAt.getTime()) errors.push(`no gap allowed: season ${prev.number} ends ${new Date(prev.ends_at).toISOString()}`);
  return errors;
}

export function checkEvent(e: { kind: string; startsAt: Date; endsAt: Date; tracks: string[]; shop: { itemId: string; tickets: number }[] }): string[] {
  const errors: string[] = [];
  if (!['featured', 'twist', 'clan_weekend'].includes(e.kind)) errors.push('kind');
  const days = (e.endsAt.getTime() - e.startsAt.getTime()) / DAY;
  if (days < 2 || days > 4) errors.push('events last 2 to 4 days');
  if (!e.tracks.length || e.tracks.some((t) => !TRACK_INDEX.some((x) => x.id === t))) errors.push('tracks must be real track ids');
  if (e.shop.length && (e.shop.length < 6 || e.shop.length > 10)) errors.push('an event shop has 6 to 10 items');
  for (const s of e.shop) if (!ITEMS_BY_ID.has(s.itemId) || !(s.tickets > 0)) errors.push(`event shop item ${s.itemId}`);
  return errors;
}

export async function liveopsRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  // ---- Config ------------------------------------------------------------------------------
  app.get('/admin/api/config', { config: { perm: 'configDraft' } }, async () => {
    const { version, config } = await activeConfig();
    const versions = await db.selectFrom('config_versions').select(['version', 'status', 'note', 'author', 'approver', 'created_at', 'activated_at']).orderBy('version', 'desc').limit(100).execute();
    return { active: { version, config }, versions };
  });

  app.get('/admin/api/config/:v', { config: { perm: 'configDraft' } }, async (req) => {
    const v = intParam((req.params as { v: string }).v);
    const row = await db.selectFrom('config_versions').selectAll().where('version', '=', v).executeTakeFirst();
    if (!row) fail(404, 'NOT_FOUND');
    const { config } = await activeConfig();
    const data = parse<GameConfig>(row.data);
    const diff = diffConfig(config, data);
    return { ...row, data, check: checkConfig(data), diff, highRisk: diff.some((d) => d.highRisk) };
  });

  app.post('/admin/api/config/drafts', { config: { perm: 'configDraft' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { data?: unknown; note?: string };
    const base = b.data ?? (await activeConfig()).config;
    const chk = checkConfig(base);
    if (!chk.ok) fail(400, 'CONFIG_INVALID', chk.errors.join('; '));
    const row = await db.insertInto('config_versions').values({ data: JSON.stringify(base), author: s.id, note: b.note ?? null, status: 'draft' }).returning('version').executeTakeFirstOrThrow();
    await audit(req, 'config.draft_create', { type: 'config', id: String(row.version) }, { reason: b.note ?? null });
    return { version: row.version };
  });

  app.put('/admin/api/config/drafts/:v', { config: { perm: 'configDraft' } }, async (req) => {
    const v = intParam((req.params as { v: string }).v);
    const b = req.body as { data: unknown; note?: string };
    const chk = checkConfig(b.data);
    if (!chk.ok) fail(400, 'CONFIG_INVALID', chk.errors.join('; '));
    const r = await db.updateTable('config_versions').set({ data: JSON.stringify(b.data), note: b.note ?? null, approver: null, reviewed_by: null, review_started_at: null, status: 'draft' }).where('version', '=', v).where('status', 'in', ['draft', 'approved']).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) fail(409, 'CONFLICT', 'only drafts can be edited');
    await audit(req, 'config.draft_save', { type: 'config', id: String(v) });
    return { ok: true, check: chk };
  });

  /** Opens the review screen; while the Owner works alone, Approve unlocks 60 seconds later. */
  app.post('/admin/api/config/drafts/:v/review', { config: { perm: 'configActivate' } }, async (req) => {
    const s = staffOf(req);
    const v = intParam((req.params as { v: string }).v);
    await db.updateTable('config_versions').set({ review_started_at: new Date(), reviewed_by: s.id }).where('version', '=', v).where('status', '=', 'draft').execute();
    return { unlocksAt: new Date(Date.now() + REVIEW_HOLD_MS).toISOString() };
  });

  app.post('/admin/api/config/drafts/:v/approve', { config: { perm: 'configActivate' } }, async (req) => {
    const s = staffOf(req);
    const v = intParam((req.params as { v: string }).v);
    const reason = reasonOf(req.body);
    const row = await db.selectFrom('config_versions').selectAll().where('version', '=', v).executeTakeFirst();
    if (!row || row.status !== 'draft') fail(409, 'CONFLICT', 'not a draft');
    const data = parse<GameConfig>(row.data);
    const chk = checkConfig(data);
    if (!chk.ok) fail(400, 'CONFIG_INVALID', chk.errors.join('; '));
    const diff = diffConfig((await activeConfig()).config, data);
    if (diff.some((d) => d.highRisk) && !can(s.roles, 'configHighRisk')) fail(403, 'FORBIDDEN', 'high-risk keys need an Admin or the Owner to approve');
    if (row.author === s.id) {
      if (!s.solo) fail(403, 'FORBIDDEN', 'the author cannot approve their own draft');
      if (row.reviewed_by !== s.id || !row.review_started_at || Date.now() - new Date(row.review_started_at as Date).getTime() < REVIEW_HOLD_MS) fail(409, 'REVIEW_HOLD', 'open the review screen and wait 60 seconds');
    }
    await db.updateTable('config_versions').set({ status: 'approved', approver: s.id }).where('version', '=', v).execute();
    await audit(req, 'config.approve', { type: 'config', id: String(v) }, { after: { diff }, reason });
    return { ok: true };
  });

  /** Activate an approved draft, or roll back to any earlier version (reason required). */
  app.post('/admin/api/config/:v/activate', { config: { perm: 'configActivate' } }, async (req) => {
    const s = staffOf(req);
    const v = intParam((req.params as { v: string }).v);
    const reason = reasonOf(req.body);
    const row = await db.selectFrom('config_versions').selectAll().where('version', '=', v).executeTakeFirst();
    if (!row) fail(404, 'NOT_FOUND');
    const rollback = row.status === 'retired';
    if (!rollback && row.status !== 'approved') fail(409, 'CONFLICT', 'approve the draft first');
    const chk = checkConfig(parse(row.data));
    if (!chk.ok) fail(400, 'CONFIG_INVALID', chk.errors.join('; '));
    const before = await activeConfig();
    await activateConfigVersion(v, rollback ? s.id : ((row.approver as string) ?? s.id));
    await audit(req, rollback ? 'config.rollback' : 'config.activate', { type: 'config', id: String(v) }, { before: { version: before.version }, after: { version: v }, reason });
    return { ok: true };
  });

  app.get('/admin/api/config-loaded', { config: { perm: 'configDraft' } }, async () => {
    const keys = await vk().keys('cfgloaded:*');
    const out: { service: string; version: number }[] = [];
    for (const k of keys) out.push({ service: k.slice('cfgloaded:'.length), version: Number(await vk().get(k)) });
    return out;
  });

  // ---- Catalog -----------------------------------------------------------------------------
  app.get('/admin/api/catalog', { config: { perm: 'viewPlayer' } }, async () => {
    const { config } = await activeConfig();
    const items = await catalogItems();
    const ov = new Set((await db.selectFrom('catalog_overrides').select('item_id').execute()).map((r) => r.item_id as string));
    return items.map((i) => ({ ...i, ...priceOf(i, config), overridden: ov.has(i.id) }));
  });

  /** Items are never deleted; the panel can hide them from the shop or change prices. */
  app.put('/admin/api/catalog/:id', { config: { perm: 'content' } }, async (req) => {
    const { id } = req.params as { id: string };
    if (!ITEMS_BY_ID.has(id)) fail(404, 'NOT_FOUND');
    const b = req.body as { hidden?: boolean; coinPrice?: number | null; gemPrice?: number | null; name?: { en: string; id: string }; releaseDate?: string };
    const reason = reasonOf(req.body);
    const data: Record<string, unknown> = {};
    if (b.hidden !== undefined) data.hidden = !!b.hidden;
    if (b.coinPrice !== undefined) data.coinPrice = b.coinPrice === null ? null : Math.max(0, Math.trunc(b.coinPrice));
    if (b.gemPrice !== undefined) data.gemPrice = b.gemPrice === null ? null : Math.max(0, Math.trunc(b.gemPrice));
    if (b.name?.en && b.name.id) data.name = { en: b.name.en.slice(0, 40), id: b.name.id.slice(0, 40) };
    if (b.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(b.releaseDate)) data.releaseDate = b.releaseDate;
    const before = await db.selectFrom('catalog_overrides').select('data').where('item_id', '=', id).executeTakeFirst();
    const merged = { ...(before ? parse<Record<string, unknown>>(before.data) : {}), ...data };
    await db.insertInto('catalog_overrides').values({ item_id: id, data: JSON.stringify(merged) }).onConflict((oc) => oc.column('item_id').doUpdateSet({ data: JSON.stringify(merged), updated_at: new Date() })).execute();
    await audit(req, 'catalog.update', { type: 'item', id }, { before: before?.data ?? null, after: merged, reason });
    return { ok: true };
  });

  app.get('/admin/api/shop/preview', { config: { perm: 'content' } }, async (req) => {
    const q = req.query as { player?: string; date?: string };
    if (!q.player) fail(400, 'BAD_REQUEST', 'player');
    const { config } = await activeConfig();
    const p = await db.selectFrom('players').select('time_zone').where('id', '=', q.player).executeTakeFirst();
    const day = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : localDate((p?.time_zone as string) ?? 'Asia/Jakarta');
    const items = dailyShop(q.player, day, await catalogItems(), new Set(), config);
    return { day, items: items.map((i) => ({ id: i.id, name: i.name, rarity: i.rarity, slot: i.slot, ...priceOf(i, config) })) };
  });

  // ---- Featured offers ---------------------------------------------------------------------
  app.get('/admin/api/offers', { config: { perm: 'content' } }, async () => db.selectFrom('featured_offers').selectAll().orderBy('starts_at', 'desc').execute());
  app.put('/admin/api/offers/:id', { config: { perm: 'content' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { name: { en: string; id: string }; items: string[]; gemPrice: number; startsAt: string; endsAt: string; perPlayerLimit?: number; hidden?: boolean };
    const reason = reasonOf(req.body);
    if (!/^[a-z0-9_-]{3,40}$/.test(id)) fail(400, 'BAD_REQUEST', 'id');
    if (!b.items?.length || b.items.some((i) => !ITEMS_BY_ID.has(i))) fail(400, 'BAD_REQUEST', 'items');
    if (!(b.gemPrice > 0) || new Date(b.endsAt) <= new Date(b.startsAt)) fail(400, 'BAD_REQUEST', 'price or dates');
    const v = { name: JSON.stringify(b.name), items: b.items, gem_price: Math.trunc(b.gemPrice), starts_at: new Date(b.startsAt), ends_at: new Date(b.endsAt), per_player_limit: b.perPlayerLimit ?? 1, hidden: !!b.hidden };
    await db.insertInto('featured_offers').values({ id, ...v }).onConflict((oc) => oc.column('id').doUpdateSet(v)).execute();
    await audit(req, 'offer.save', { type: 'offer', id }, { after: b, reason });
    return { ok: true };
  });

  // ---- Seasons -----------------------------------------------------------------------------
  app.get('/admin/api/seasons', { config: { perm: 'content' } }, async () =>
    db.selectFrom('seasons').select(['id', 'number', 'theme', 'starts_at', 'ends_at', 'status', 'ranked_pool']).orderBy('number', 'desc').execute(),
  );

  app.get('/admin/api/seasons/:n', { config: { perm: 'content' } }, async (req) => {
    const n = intParam((req.params as { n: string }).n);
    const s = await db.selectFrom('seasons').selectAll().where('number', '=', n).executeTakeFirst();
    if (!s) fail(404, 'NOT_FOUND');
    return { ...s, pass: parse<PassTier[]>(s.pass) };
  });

  /** Schedules the next season (generated pass unless one is given); the checker must pass. */
  app.post('/admin/api/seasons', { config: { perm: 'content' } }, async (req) => {
    const b = req.body as { number: number; theme: string; startsAt?: string; weeks?: number; pass?: PassTier[]; rankedPool?: string[] };
    const reason = reasonOf(req.body);
    if (!Number.isInteger(b.number) || b.number < 1) fail(400, 'BAD_REQUEST', 'season number');
    const { config } = await activeConfig();
    const others = (await db.selectFrom('seasons').select(['number', 'starts_at', 'ends_at']).execute()) as { number: number; starts_at: Date; ends_at: Date }[];
    const prev = others.filter((o) => o.number < b.number).sort((a, x) => x.number - a.number)[0];
    const startsAt = b.startsAt ? new Date(b.startsAt) : prev ? new Date(prev.ends_at) : mondayOnOrAfter(new Date(Date.now() + 8 * DAY));
    const endsAt = new Date(startsAt.getTime() + (b.weeks ?? config.seasons.lengthWeeks) * 7 * DAY);
    const pass = b.pass ?? generatePassTiers(b.number, config);
    const { rankedPool } = await import('@inkwheel/core');
    const pool = b.rankedPool ?? rankedPool(b.number, config.seasons.rankedPoolSize);
    const errors = checkSeason({ number: b.number, startsAt, endsAt, pass, rankedPool: pool }, others);
    if (errors.length) fail(400, 'SEASON_INVALID', errors.join('; '));
    await db
      .insertInto('seasons')
      .values({ number: b.number, theme: String(b.theme).slice(0, 60), starts_at: startsAt, ends_at: endsAt, pass: JSON.stringify(pass), ranked_pool: pool, status: 'scheduled' })
      .onConflict((oc) => oc.column('number').doUpdateSet({ theme: String(b.theme).slice(0, 60), starts_at: startsAt, ends_at: endsAt, pass: JSON.stringify(pass), ranked_pool: pool }).where('seasons.status', '=', 'scheduled'))
      .execute();
    await audit(req, 'season.schedule', { type: 'season', id: String(b.number) }, { after: { startsAt, endsAt, pool }, reason });
    return { ok: true, startsAt, endsAt };
  });

  // ---- Events ------------------------------------------------------------------------------
  app.get('/admin/api/events', { config: { perm: 'content' } }, async () => db.selectFrom('events_live').selectAll().orderBy('starts_at', 'desc').limit(100).execute());

  app.post('/admin/api/events', { config: { perm: 'content' } }, async (req) => {
    const b = req.body as { id?: string; kind: string; name: { en: string; id: string }; startsAt: string; endsAt: string; tracks: string[]; twist?: { gravityScale?: number; surface?: string; theme?: string; weather?: string }; shop?: { itemId: string; tickets: number }[]; ticketTable?: number[] };
    const reason = reasonOf(req.body);
    const ev = { kind: b.kind, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), tracks: b.tracks ?? [], shop: b.shop ?? [] };
    const errors = checkEvent(ev);
    if (b.twist?.gravityScale !== undefined && (b.twist.gravityScale < 0.4 || b.twist.gravityScale > 1.5)) errors.push('gravity scale is 0.4 to 1.5');
    if (b.twist?.weather && b.twist.weather !== 'random' && !Object.keys(DEFAULT_CONFIG.weather.types).includes(b.twist.weather)) errors.push('weather');
    if (b.twist?.surface && !['ice', 'mud', 'sand', 'snow', 'grass', 'road'].includes(b.twist.surface)) errors.push('surface');
    if (errors.length) fail(400, 'EVENT_INVALID', errors.join('; '));
    const values = {
      kind: b.kind,
      name: JSON.stringify(b.name),
      starts_at: ev.startsAt,
      ends_at: ev.endsAt,
      tracks: ev.tracks,
      twist: JSON.stringify(b.twist ?? {}),
      shop: JSON.stringify(ev.shop),
      ticket_table: b.ticketTable ?? [20, 16, 13, 10, 8, 6, 5, 4],
    };
    let id = b.id;
    if (id) await db.updateTable('events_live').set(values).where('id', '=', id).where('status', '=', 'scheduled').execute();
    else id = (await db.insertInto('events_live').values(values).returning('id').executeTakeFirstOrThrow()).id as string;
    await audit(req, b.id ? 'event.update' : 'event.create', { type: 'event', id }, { after: b, reason });
    return { id };
  });

  app.post('/admin/api/events/:id/cancel', { config: { perm: 'content' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    await db.updateTable('events_live').set({ status: 'ended', ends_at: new Date() }).where('id', '=', id).where('status', 'in', ['scheduled', 'active']).execute();
    await toAll({ t: 'config.changed', d: { version: 0 } });
    await audit(req, 'event.cancel', { type: 'event', id }, { reason });
    return { ok: true };
  });

  // ---- Broadcasts --------------------------------------------------------------------------
  async function audienceSize(a: BroadcastAudience): Promise<number> {
    let n = 0;
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await db.selectFrom('players').select(['id', 'country', 'level', 'age_band', 'is_payer', 'created_at']).where('status', '=', 'active').where('id', '>', after).orderBy('id').limit(2000).execute();
      if (!rows.length) break;
      after = rows[rows.length - 1]!.id as string;
      for (const p of rows) if (matchesAudience(a, { ...p, id: p.id as string })) n++;
    }
    return n;
  }

  function normalizeAudience(a: BroadcastAudience & { activeDays?: number }, withOffer: boolean): BroadcastAudience {
    const out: BroadcastAudience = { ...a };
    // Never offers to under-13 players.
    if (withOffer) out.ageBands = (a.ageBands ?? ['unknown', '13to15', '16to17', 'adult']).filter((b) => b !== 'under13');
    return out;
  }

  app.get('/admin/api/broadcasts', { config: { perm: 'broadcast' } }, async () => db.selectFrom('inbox_broadcasts').selectAll().orderBy('starts_at', 'desc').limit(100).execute());

  app.post('/admin/api/broadcasts/preview', { config: { perm: 'broadcast' } }, async (req) => {
    const b = req.body as { audience: BroadcastAudience; rewards?: unknown; type?: string };
    return { audienceSize: await audienceSize(normalizeAudience(b.audience ?? { all: true }, b.type === 'offer')) };
  });

  app.post('/admin/api/broadcasts', { config: { perm: 'broadcast' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { type: 'announcement' | 'compensation' | 'celebration' | 'offer'; title: { en: string; id: string }; body: { en: string; id: string }; audience: BroadcastAudience; channels?: ('inbox' | 'push' | 'email')[]; rewards?: { coins?: number; gems?: number; items?: string[] }; link?: string; startsAt?: string; expiresAt: string };
    const reason = reasonOf(req.body);
    if (!b.title?.en || !b.title.id || !b.body?.en || !b.body.id) fail(400, 'BAD_REQUEST', 'title and body in both languages');
    if (b.rewards && !['compensation', 'celebration'].includes(b.type)) fail(400, 'BAD_REQUEST', 'rewards are only for compensation or season celebrations');
    if (b.rewards?.items?.some((i) => !ITEMS_BY_ID.has(i))) fail(400, 'BAD_REQUEST', 'items');
    if (b.rewards && ((b.rewards.gems ?? 0) > 100 || (b.rewards.coins ?? 0) > 2000) && !can(s.roles, 'grantUnlimited')) fail(403, 'FORBIDDEN', 'over the compensation policy; ask an Admin');
    const startsAt = b.startsAt ? new Date(b.startsAt) : new Date();
    const expiresAt = new Date(b.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || Number.isNaN(startsAt.getTime())) fail(400, 'BAD_REQUEST', 'a valid expiry date is required');
    if (expiresAt <= startsAt) fail(400, 'BAD_REQUEST', 'expiry must be after the send time');
    const audience = normalizeAudience(b.audience ?? { all: true }, b.type === 'offer');
    const row = await db
      .insertInto('inbox_broadcasts')
      .values({
        type: b.type,
        title: JSON.stringify(b.title),
        body: JSON.stringify(b.body),
        rewards: b.rewards ? JSON.stringify(b.rewards) : null,
        link: b.link ?? null,
        audience: JSON.stringify(audience),
        channels: b.channels?.length ? b.channels : ['inbox'],
        starts_at: startsAt,
        expires_at: expiresAt,
        created_by: s.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await audit(req, 'broadcast.create', { type: 'broadcast', id: row.id as string }, { after: { ...b, audience }, reason });
    return { id: row.id, audienceSize: await audienceSize(audience) };
  });

  app.post('/admin/api/broadcasts/:id/cancel', { config: { perm: 'broadcast' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    await db.updateTable('inbox_broadcasts').set({ expires_at: new Date() }).where('id', '=', id).execute();
    await audit(req, 'broadcast.cancel', { type: 'broadcast', id }, { reason });
    return { ok: true };
  });

  /**
   * Compensation (Live-ops spec): players active in the last 24 hours, or every real player in a race,
   * get the reward through a targeted broadcast.
   */
  app.post('/admin/api/compensation', { config: { perm: 'broadcast' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { scope: 'active24h' | 'race'; raceId?: string; rewards: { coins?: number; gems?: number }; title: { en: string; id: string }; body: { en: string; id: string } };
    const reason = reasonOf(req.body);
    if (!b.rewards || typeof b.rewards !== 'object') fail(400, 'BAD_REQUEST', 'rewards');
    if ((b.rewards.gems ?? 0) > 100 || (b.rewards.coins ?? 0) > 2000) {
      if (!can(s.roles, 'grantUnlimited')) fail(403, 'FORBIDDEN', 'over the compensation policy; ask an Admin');
    }
    let ids: string[];
    if (b.scope === 'race') {
      if (!b.raceId) fail(400, 'BAD_REQUEST', 'raceId');
      ids = (await db.selectFrom('race_entries').select('player_id').where('race_id', '=', b.raceId).where('player_id', 'is not', null).execute()).map((r) => r.player_id as string);
    } else {
      ids = (await db.selectFrom('players').select('id').where('status', '=', 'active').where('last_seen_at', '>', sql<Date>`now() - interval '24 hours'`).execute()).map((r) => r.id as string);
    }
    const row = await db
      .insertInto('inbox_broadcasts')
      .values({ type: 'compensation', title: JSON.stringify(b.title), body: JSON.stringify(b.body), rewards: JSON.stringify(b.rewards), audience: JSON.stringify({ playerIds: ids }), channels: ['inbox'], starts_at: new Date(), expires_at: new Date(Date.now() + 30 * DAY), created_by: s.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await audit(req, 'compensation.send', { type: 'broadcast', id: row.id as string }, { after: { scope: b.scope, raceId: b.raceId, players: ids.length, rewards: b.rewards }, reason });
    return { id: row.id, players: ids.length };
  });

  // ---- Maintenance -------------------------------------------------------------------------
  app.get('/admin/api/maintenance', { config: { perm: 'maintenance' } }, async () => ({
    current: await currentMaintenance(),
    windows: await db.selectFrom('maintenance').selectAll().orderBy('starts_at', 'desc').limit(50).execute(),
  }));

  app.post('/admin/api/maintenance', { config: { perm: 'maintenance' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { startsAt?: string; endsAt: string; message: { en: string; id: string }; emergency?: boolean };
    const reason = reasonOf(req.body);
    if (b.emergency) requirePerm(req, 'emergency');
    if (!b.message?.en || !b.message.id) fail(400, 'BAD_REQUEST', 'message in both languages');
    const startsAt = b.emergency ? new Date() : new Date(String(b.startsAt));
    const endsAt = new Date(b.endsAt);
    if (!(endsAt > startsAt)) fail(400, 'BAD_REQUEST', 'end after start');
    if (!b.emergency && startsAt.getTime() - Date.now() < 24 * 3600000) fail(400, 'TOO_SOON', 'scheduled maintenance is announced at least 24 hours ahead; use emergency maintenance for incidents');
    const row = await db
      .insertInto('maintenance')
      .values({ starts_at: startsAt, ends_at: endsAt, message: JSON.stringify(b.message), status: b.emergency ? 'active' : 'scheduled', emergency: !!b.emergency, created_by: s.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await clearMaintenanceCache();
    // Announce: an inbox broadcast to everyone, and the socket message for clients already open.
    await db
      .insertInto('inbox_broadcasts')
      .values({
        type: 'announcement',
        title: JSON.stringify({ en: 'Maintenance', id: 'Pemeliharaan' }),
        body: JSON.stringify(b.message),
        audience: JSON.stringify({ all: true }),
        channels: ['inbox'],
        starts_at: new Date(),
        expires_at: endsAt,
        created_by: s.id,
      })
      .execute();
    await toAll({ t: 'maintenance', d: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), message: b.message, active: !!b.emergency } });
    await audit(req, b.emergency ? 'maintenance.emergency' : 'maintenance.schedule', { type: 'maintenance', id: String(row.id) }, { after: b, reason });
    return { id: row.id };
  });

  app.post('/admin/api/maintenance/:id/:action', { config: { perm: 'maintenance' } }, async (req) => {
    const { id, action } = req.params as { id: string; action: 'extend' | 'end' | 'cancel' | 'start-now' };
    const b = req.body as { endsAt?: string };
    const reason = reasonOf(req.body);
    const now = new Date();
    if (action === 'extend') {
      if (!b.endsAt) fail(400, 'BAD_REQUEST', 'endsAt');
      await db.updateTable('maintenance').set({ ends_at: new Date(b.endsAt) }).where('id', '=', intParam(id)).execute();
    } else if (action === 'end') await db.updateTable('maintenance').set({ status: 'ended', ends_at: now }).where('id', '=', intParam(id)).execute();
    else if (action === 'cancel') await db.updateTable('maintenance').set({ status: 'cancelled' }).where('id', '=', intParam(id)).where('status', '=', 'scheduled').execute();
    else if (action === 'start-now') {
      requirePerm(req, 'emergency');
      await db.updateTable('maintenance').set({ status: 'active', starts_at: now }).where('id', '=', intParam(id)).execute();
    } else fail(400, 'BAD_REQUEST');
    await clearMaintenanceCache();
    const m = await currentMaintenance();
    const row = await db.selectFrom('maintenance').selectAll().where('id', '=', intParam(id)).executeTakeFirstOrThrow();
    await toAll({ t: 'maintenance', d: { startsAt: new Date(row.starts_at as Date).toISOString(), endsAt: new Date(row.ends_at as Date).toISOString(), message: parse<Record<string, string>>(row.message), active: !!m?.active } });
    if (action === 'end') await toAll({ t: 'config.changed', d: { version: (await activeConfig()).version } });
    await audit(req, `maintenance.${action}`, { type: 'maintenance', id }, { after: b, reason });
    return { ok: true };
  });

  void sendInbox;
}
