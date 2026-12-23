import { ITEMS, TRACK_INDEX } from '@inkwheel/catalog';
import {
  activeSanctions,
  bannedWords,
  capabilities,
  currentSeason,
  findBannedWord,
  getLoadout,
  hasKind,
  loadGateInput,
  sendInbox,
  toPlayer,
  token,
  vk,
} from '@inkwheel/core';
import { getDb, sql, type Tx } from '@inkwheel/db';
import {
  BlockBody,
  ClanCreateBody,
  ClanPatchBody,
  ClanRoleBody,
  FriendRequestBody,
  PartyInviteBody,
  dmChannel,
  type ChatMessageDto,
  type ClanDto,
  type FriendDto,
  type FriendsResponse,
  type League,
  type PublicProfile,
} from '@inkwheel/proto';
import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { ctx, fail, type Ctx } from '../http.js';

const CLAN_MAX = 30;
const OFFICERS_MAX = 2;

export const pair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

export async function isBlockedEither(a: string, b: string, db: Tx | ReturnType<typeof getDb> = getDb()): Promise<boolean> {
  const r = await db
    .selectFrom('blocks')
    .select('blocker')
    .where((eb) => eb.or([eb.and([eb('blocker', '=', a), eb('blocked', '=', b)]), eb.and([eb('blocker', '=', b), eb('blocked', '=', a)])]))
    .executeTakeFirst();
  return !!r;
}

export async function areFriends(a: string, b: string): Promise<boolean> {
  const [x, y] = pair(a, b);
  return !!(await getDb().selectFrom('friendships').select('a').where('a', '=', x).where('b', '=', y).executeTakeFirst());
}

async function presenceOf(ids: string[]): Promise<Map<string, { state: string; roomId?: string }>> {
  const out = new Map<string, { state: string; roomId?: string }>();
  if (!ids.length) return out;
  const pipe = vk().pipeline();
  for (const id of ids) pipe.hgetall(`presence:${id}`);
  const res = (await pipe.exec()) ?? [];
  ids.forEach((id, i) => {
    const h = (res[i]?.[1] ?? {}) as Record<string, string>;
    out.set(id, h.state ? { state: h.state, roomId: h.roomId || undefined } : { state: 'offline' });
  });
  return out;
}

async function requireOnline(c: Ctx): Promise<void> {
  const caps = capabilities(await loadGateInput(c.playerId), c.cfg);
  if (!caps.online) fail(403, caps.limitedMode ? 'CONSENT_PENDING' : 'FORBIDDEN');
}

async function clanDto(clanId: string, viewer: string): Promise<ClanDto> {
  const db = getDb();
  const cl = await db.selectFrom('clans').selectAll().where('id', '=', clanId).where('status', '=', 'active').executeTakeFirst();
  if (!cl) fail(404, 'NOT_FOUND');
  const members = await db
    .selectFrom('clan_members')
    .innerJoin('players', 'players.id', 'clan_members.player_id')
    .select(['players.id', 'players.display_name', 'players.level', 'clan_members.role', 'clan_members.weekly_points', 'clan_members.joined_at'])
    .where('clan_members.clan_id', '=', clanId)
    .orderBy('clan_members.weekly_points', 'desc')
    .execute();
  const pres = await presenceOf(members.map((m) => m.id as string));
  const mine = members.find((m) => m.id === viewer);
  const isOfficer = mine && (mine.role === 'leader' || mine.role === 'officer');
  const pending = isOfficer
    ? await db
        .selectFrom('clan_requests')
        .innerJoin('players', 'players.id', 'clan_requests.player_id')
        .select(['players.id', 'players.display_name', 'players.level'])
        .where('clan_requests.clan_id', '=', clanId)
        .where('clan_requests.kind', '=', 'request')
        .execute()
    : [];
  const level = Number(cl.level);
  const goal = [1000, 2500, 5000].map((x) => x + 250 * (level - 1));
  return {
    id: cl.id as string,
    name: cl.name as string,
    tag: cl.tag as string,
    description: cl.description as string,
    emblem: (typeof cl.emblem === 'string' ? JSON.parse(cl.emblem) : cl.emblem) as ClanDto['emblem'],
    joinRule: cl.join_rule as ClanDto['joinRule'],
    minLevel: Number(cl.min_level),
    level,
    points: Number(cl.points),
    weeklyPoints: Number(cl.weekly_points),
    weeklyGoal: { tiers: goal, rewards: [{ coins: 300 }, { coins: 600 }, { coins: 1000, items: ITEMS.filter((i) => i.set === 'clan_goal').map((i) => i.id) }] },
    country: (cl.country as string) ?? null,
    members: members.map((m) => ({ id: m.id as string, displayName: m.display_name as string, role: m.role as string, weeklyPoints: Number(m.weekly_points), level: Number(m.level), presence: pres.get(m.id as string)?.state ?? 'offline' })),
    memberCount: members.length,
    myRole: (mine?.role as string) ?? null,
    pending: pending.map((p) => ({ id: p.id as string, displayName: p.display_name as string, level: Number(p.level) })),
  };
}

async function checkClanText(name?: string, tag?: string, description?: string): Promise<void> {
  const list = await bannedWords();
  for (const t of [name, tag, description]) if (t && findBannedWord(t, list)) fail(400, 'NAME_BANNED_WORD');
}

async function addFriendship(tx: Tx, a: string, b: string): Promise<void> {
  const [x, y] = pair(a, b);
  await tx.insertInto('friendships').values({ a: x, b: y }).onConflict((oc) => oc.columns(['a', 'b']).doNothing()).execute();
  await tx.deleteFrom('friend_requests').where((eb) => eb.or([eb.and([eb('from_id', '=', a), eb('to_id', '=', b)]), eb.and([eb('from_id', '=', b), eb('to_id', '=', a)])])).execute();
}

async function passLeadership(tx: Tx, clanId: string, leaving: string): Promise<void> {
  const next = await tx
    .selectFrom('clan_members')
    .select('player_id')
    .where('clan_id', '=', clanId)
    .where('player_id', '!=', leaving)
    .orderBy(sql`case role when 'officer' then 0 else 1 end`)
    .orderBy('joined_at')
    .executeTakeFirst();
  if (next) await tx.updateTable('clan_members').set({ role: 'leader' }).where('clan_id', '=', clanId).where('player_id', '=', next.player_id).execute();
  else await tx.updateTable('clans').set({ status: 'disbanded' }).where('id', '=', clanId).execute();
}

export async function leaveClan(tx: Tx, playerId: string): Promise<void> {
  const m = await tx.selectFrom('clan_members').select(['clan_id', 'role']).where('player_id', '=', playerId).executeTakeFirst();
  if (!m) return;
  if (m.role === 'leader') await passLeadership(tx, m.clan_id as string, playerId);
  await tx.deleteFrom('clan_members').where('player_id', '=', playerId).execute();
}

export async function socialRoutes(app: FastifyInstance): Promise<void> {
  // ---------- Friends ----------
  app.get('/v1/friends', async (req): Promise<FriendsResponse> => {
    const c = ctx(req);
    const db = getDb();
    const me = await db.selectFrom('players').select('friend_code').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    const fr = await db.selectFrom('friendships').selectAll().where((eb) => eb.or([eb('a', '=', c.playerId), eb('b', '=', c.playerId)])).execute();
    const ids = fr.map((f) => (f.a === c.playerId ? f.b : f.a) as string);
    const ps = ids.length
      ? await db.selectFrom('players').leftJoin('loadouts', 'loadouts.player_id', 'players.id').select(['players.id', 'players.display_name', 'players.level', 'loadouts.frame', 'loadouts.rider']).where('players.id', 'in', ids).where('players.status', '=', 'active').execute()
      : [];
    const pres = await presenceOf(ids);
    const unreadRaw = ids.length ? await vk().hgetall(`dmunread:${c.playerId}`) : {};
    const friends: FriendDto[] = ps.map((p) => {
      const f = fr.find((x) => x.a === p.id || x.b === p.id)!;
      const pr = pres.get(p.id as string)!;
      return {
        id: p.id as string,
        displayName: p.display_name as string,
        level: Number(p.level),
        frame: (p.frame as string) ?? null,
        rider: (p.rider as string) ?? null,
        presence: { state: pr.state as FriendDto['presence']['state'], roomId: pr.roomId, joinable: pr.state === 'room' && !!pr.roomId },
        favourite: f.a === c.playerId ? !!f.favourite_a : !!f.favourite_b,
        unread: Number(unreadRaw[p.id as string] ?? 0),
      };
    });
    const inc = await db.selectFrom('friend_requests').innerJoin('players', 'players.id', 'friend_requests.from_id').select(['players.id', 'players.display_name', 'players.level', 'friend_requests.created_at']).where('friend_requests.to_id', '=', c.playerId).where('friend_requests.created_at', '>', new Date(Date.now() - 7 * 86400_000)).execute();
    const out = await db.selectFrom('friend_requests').innerJoin('players', 'players.id', 'friend_requests.to_id').select(['players.id', 'players.display_name', 'friend_requests.created_at']).where('friend_requests.from_id', '=', c.playerId).where('friend_requests.created_at', '>', new Date(Date.now() - 7 * 86400_000)).execute();
    return {
      friendCode: me.friend_code as string,
      friends,
      incoming: inc.map((r) => ({ id: r.id as string, displayName: r.display_name as string, level: Number(r.level), createdAt: new Date(r.created_at as Date).toISOString() })),
      outgoing: out.map((r) => ({ id: r.id as string, displayName: r.display_name as string, createdAt: new Date(r.created_at as Date).toISOString() })),
    };
  });

  app.post('/v1/friends/requests', { config: { rate: 'friendReq' }, schema: { body: FriendRequestBody } }, async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const b = req.body as { playerId?: string; friendCode?: string };
    const db = getDb();
    let target: { id: string; age_band: string } | undefined;
    if (b.friendCode) target = (await db.selectFrom('players').select(['id', 'age_band']).where('friend_code', '=', b.friendCode.toUpperCase()).where('status', '=', 'active').executeTakeFirst()) as typeof target;
    else if (b.playerId) target = (await db.selectFrom('players').select(['id', 'age_band']).where('id', '=', b.playerId).where('status', '=', 'active').executeTakeFirst()) as typeof target;
    if (!target) fail(404, 'NOT_FOUND');
    if (target.id === c.playerId) fail(400, 'VALIDATION');
    // Players under 16 accept friend requests only by friend code.
    if (!b.friendCode && (target.age_band === 'under13' || target.age_band === '13to15')) fail(403, 'FORBIDDEN', 'this player can be added by friend code only');
    if (await isBlockedEither(c.playerId, target.id)) fail(403, 'BLOCKED');
    const tcaps = capabilities(await loadGateInput(target.id), c.cfg);
    if (!tcaps.online) fail(404, 'NOT_FOUND');
    if (await areFriends(c.playerId, target.id)) fail(409, 'CONFLICT', 'already friends');
    const count = await db.selectFrom('friendships').select(sql<number>`count(*)`.as('n')).where((eb) => eb.or([eb('a', '=', c.playerId), eb('b', '=', c.playerId)])).executeTakeFirstOrThrow();
    if (Number(count.n) >= c.cfg.limits.friendsMax) fail(409, 'FRIENDS_FULL');
    const pend = await db.selectFrom('friend_requests').select(sql<number>`count(*)`.as('n')).where('from_id', '=', c.playerId).executeTakeFirstOrThrow();
    if (Number(pend.n) >= c.cfg.limits.pendingRequestsMax) fail(409, 'LIMIT_REACHED');
    const reverse = await db.selectFrom('friend_requests').select('from_id').where('from_id', '=', target.id).where('to_id', '=', c.playerId).executeTakeFirst();
    if (reverse) {
      await db.transaction().execute((tx) => addFriendship(tx, c.playerId, target!.id));
      void toPlayer(target.id, { t: 'friend.update' });
      return { status: 'friends' };
    }
    await db.insertInto('friend_requests').values({ from_id: c.playerId, to_id: target.id }).onConflict((oc) => oc.columns(['from_id', 'to_id']).doUpdateSet({ created_at: new Date() })).execute();
    const me = await db.selectFrom('players').select('display_name').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    await sendInbox({ playerId: target.id, type: 'social', titleKey: 'inbox.friend_request.title', bodyKey: 'inbox.friend_request.body', params: { name: me.display_name }, action: { kind: 'friend_request', ref: c.playerId } });
    void toPlayer(target.id, { t: 'friend.update' });
    return { status: 'sent' };
  });

  app.post('/v1/friends/requests/:id/accept', async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const from = (req.params as { id: string }).id;
    const db = getDb();
    const r = await db.selectFrom('friend_requests').select('from_id').where('from_id', '=', from).where('to_id', '=', c.playerId).executeTakeFirst();
    if (!r) fail(404, 'NOT_FOUND');
    if (await isBlockedEither(c.playerId, from)) fail(403, 'BLOCKED');
    await db.transaction().execute(async (tx) => {
      await addFriendship(tx, c.playerId, from);
      await tx.updateTable('inbox').set({ read_at: new Date(), claimed_at: new Date() }).where('player_id', '=', c.playerId).where(sql`action->>'ref'`, '=', from).where(sql`action->>'kind'`, '=', 'friend_request').execute();
    });
    void toPlayer(from, { t: 'friend.update' });
    void toPlayer(c.playerId, { t: 'friend.update' });
    return { status: 'friends' };
  });

  app.post('/v1/friends/requests/:id/decline', async (req) => {
    const c = ctx(req);
    const from = (req.params as { id: string }).id;
    await getDb().deleteFrom('friend_requests').where('from_id', '=', from).where('to_id', '=', c.playerId).execute();
    await getDb().deleteFrom('inbox').where('player_id', '=', c.playerId).where(sql`action->>'ref'`, '=', from).where(sql`action->>'kind'`, '=', 'friend_request').execute();
    return { ok: true };
  });

  app.delete('/v1/friends/requests/:id', async (req) => {
    const c = ctx(req);
    const to = (req.params as { id: string }).id;
    await getDb().deleteFrom('friend_requests').where('from_id', '=', c.playerId).where('to_id', '=', to).execute();
    return { ok: true };
  });

  app.delete('/v1/friends/:playerId', async (req) => {
    const c = ctx(req);
    const other = (req.params as { playerId: string }).playerId;
    const [x, y] = pair(c.playerId, other);
    await getDb().deleteFrom('friendships').where('a', '=', x).where('b', '=', y).execute();
    void toPlayer(other, { t: 'friend.update' });
    return { ok: true };
  });

  app.post('/v1/friends/:playerId/favourite', { schema: { body: T.Object({ on: T.Boolean() }) } }, async (req) => {
    const c = ctx(req);
    const other = (req.params as { playerId: string }).playerId;
    const on = (req.body as { on: boolean }).on;
    const [x, y] = pair(c.playerId, other);
    await getDb().updateTable('friendships').set(x === c.playerId ? { favourite_a: on } : { favourite_b: on }).where('a', '=', x).where('b', '=', y).execute();
    return { ok: true };
  });

  // ---------- Blocks and mutes ----------
  app.get('/v1/blocks', async (req) => {
    const c = ctx(req);
    const rows = await getDb().selectFrom('blocks').innerJoin('players', 'players.id', 'blocks.blocked').select(['players.id', 'players.display_name', 'blocks.created_at']).where('blocks.blocker', '=', c.playerId).execute();
    return { items: rows.map((r) => ({ id: r.id, displayName: r.display_name, createdAt: new Date(r.created_at as Date).toISOString() })) };
  });

  app.post('/v1/blocks', { schema: { body: BlockBody } }, async (req) => {
    const c = ctx(req);
    const other = (req.body as { playerId: string }).playerId;
    if (other === c.playerId) fail(400, 'VALIDATION');
    await getDb().transaction().execute(async (tx) => {
      await tx.insertInto('blocks').values({ blocker: c.playerId, blocked: other }).onConflict((oc) => oc.columns(['blocker', 'blocked']).doNothing()).execute();
      const [x, y] = pair(c.playerId, other);
      await tx.deleteFrom('friendships').where('a', '=', x).where('b', '=', y).execute();
      await tx.deleteFrom('friend_requests').where((eb) => eb.or([eb.and([eb('from_id', '=', c.playerId), eb('to_id', '=', other)]), eb.and([eb('from_id', '=', other), eb('to_id', '=', c.playerId)])])).execute();
    });
    await vk().sadd(`blocks:${c.playerId}`, other);
    await leavePartyWith(c.playerId, other);
    void toPlayer(other, { t: 'friend.update' });
    return { ok: true };
  });

  app.delete('/v1/blocks/:playerId', async (req) => {
    const c = ctx(req);
    const other = (req.params as { playerId: string }).playerId;
    await getDb().deleteFrom('blocks').where('blocker', '=', c.playerId).where('blocked', '=', other).execute();
    await vk().srem(`blocks:${c.playerId}`, other);
    return { ok: true };
  });

  app.post('/v1/mutes', { schema: { body: BlockBody } }, async (req) => {
    const c = ctx(req);
    const other = (req.body as { playerId: string }).playerId;
    await getDb().insertInto('mutes').values({ muter: c.playerId, muted: other }).onConflict((oc) => oc.columns(['muter', 'muted']).doNothing()).execute();
    await vk().sadd(`mutes:${c.playerId}`, other);
    return { ok: true };
  });

  app.delete('/v1/mutes/:playerId', async (req) => {
    const c = ctx(req);
    const other = (req.params as { playerId: string }).playerId;
    await getDb().deleteFrom('mutes').where('muter', '=', c.playerId).where('muted', '=', other).execute();
    await vk().srem(`mutes:${c.playerId}`, other);
    return { ok: true };
  });

  // ---------- Parties (Valkey, 2 to 4 friends, 2 h idle expiry) ----------
  app.post('/v1/parties', async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const existing = await vk().get(`partyof:${c.playerId}`);
    if (existing) return partyView(existing);
    const id = `p_${token(8)}`;
    await vk().hset(`party:${id}`, { leader: c.playerId, members: JSON.stringify([c.playerId]), queued: '0' });
    await vk().expire(`party:${id}`, 7200);
    await vk().set(`partyof:${c.playerId}`, id, 'EX', 7200);
    return partyView(id);
  });

  app.post('/v1/parties/:id/invite', { schema: { body: PartyInviteBody } }, async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const other = (req.body as { playerId: string }).playerId;
    const p = await vk().hgetall(`party:${id}`);
    if (!p.leader) fail(404, 'NOT_FOUND');
    if (p.leader !== c.playerId) fail(403, 'FORBIDDEN');
    if (!(await areFriends(c.playerId, other))) fail(403, 'FORBIDDEN', 'friends only');
    if (await isBlockedEither(c.playerId, other)) fail(403, 'BLOCKED');
    const members = JSON.parse(p.members ?? '[]') as string[];
    if (members.length >= 4) fail(409, 'ROOM_FULL');
    await vk().set(`partyinv:${id}:${other}`, '1', 'EX', 300);
    const me = await getDb().selectFrom('players').select('display_name').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    void toPlayer(other, { t: 'invite.party', d: { from: { id: c.playerId, name: me.display_name as string }, partyId: id } });
    return { ok: true };
  });

  // Invite a friend into a Friends room by its code (Client UI spec, Room fill). Rate limited.
  app.post('/v1/rooms/invite', { schema: { body: T.Object({ playerId: T.String(), roomCode: T.String({ pattern: '^[A-Z0-9]{4,8}$' }) }, { additionalProperties: false }) } }, async (req) => {
    const c = ctx(req);
    const b = req.body as { playerId: string; roomCode: string };
    if (!(await areFriends(c.playerId, b.playerId))) fail(403, 'FORBIDDEN', 'friends only');
    if (await isBlockedEither(c.playerId, b.playerId)) fail(403, 'BLOCKED');
    const n = await vk().incr(`roominv:${c.playerId}`);
    if (n === 1) await vk().expire(`roominv:${c.playerId}`, 60);
    if (n > 10) fail(429, 'RATE_LIMITED');
    const me = await getDb().selectFrom('players').select('display_name').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    void toPlayer(b.playerId, { t: 'invite.room', d: { from: { id: c.playerId, name: me.display_name as string }, roomCode: b.roomCode, expiresAt: new Date(Date.now() + 120_000).toISOString() } });
    return { ok: true };
  });

  app.post('/v1/parties/:id/join', async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const id = (req.params as { id: string }).id;
    if (!(await vk().get(`partyinv:${id}:${c.playerId}`))) fail(403, 'FORBIDDEN', 'no invite');
    const p = await vk().hgetall(`party:${id}`);
    if (!p.leader) fail(404, 'NOT_FOUND');
    const members = JSON.parse(p.members ?? '[]') as string[];
    if (members.length >= 4) fail(409, 'ROOM_FULL');
    for (const m of members) if (await isBlockedEither(c.playerId, m)) fail(403, 'BLOCKED');
    const prev = await vk().get(`partyof:${c.playerId}`);
    if (prev && prev !== id) await leaveParty(c.playerId, prev);
    members.push(c.playerId);
    await vk().hset(`party:${id}`, { members: JSON.stringify(members) });
    await vk().expire(`party:${id}`, 7200);
    await vk().set(`partyof:${c.playerId}`, id, 'EX', 7200);
    await vk().del(`partyinv:${id}:${c.playerId}`);
    await broadcastParty(id);
    return partyView(id);
  });

  app.post('/v1/parties/:id/leave', async (req) => {
    const c = ctx(req);
    await leaveParty(c.playerId, (req.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/v1/parties/me', async (req) => {
    const c = ctx(req);
    const id = await vk().get(`partyof:${c.playerId}`);
    return id ? partyView(id) : null;
  });

  // ---------- Players ----------
  app.get('/v1/players/search', { schema: { querystring: T.Object({ q: T.String({ minLength: 2, maxLength: 32 }) }) } }, async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const q = (req.query as { q: string }).q.trim();
    const db = getDb();
    const byCode = /^[A-Z2-9]{8}$/i.test(q) ? await db.selectFrom('players').select(['id', 'display_name', 'level']).where('friend_code', '=', q.toUpperCase()).where('status', '=', 'active').execute() : [];
    // Players under 16 never appear in name search (friend code only).
    const byName = await db
      .selectFrom('players')
      .select(['id', 'display_name', 'level'])
      .where('name_lower', 'like', `${q.toLowerCase().replace(/[%_\\]/g, '')}%`)
      .where('status', '=', 'active')
      .where('age_band', 'in', ['16to17', 'adult'])
      .where('id', '!=', c.playerId)
      .limit(20)
      .execute();
    const blocked = new Set(await vk().smembers(`blocks:${c.playerId}`));
    const seen = new Set<string>();
    const items = [...byCode, ...byName].filter((p) => !blocked.has(p.id as string) && !seen.has(p.id as string) && seen.add(p.id as string)).map((p) => ({ id: p.id, displayName: p.display_name, level: Number(p.level) }));
    return { items };
  });

  app.get('/v1/players/:id', async (req): Promise<PublicProfile> => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const p = await db.selectFrom('players').select(['id', 'display_name', 'level', 'prestige', 'races_total', 'wins_total', 'podiums_total', 'status']).where('id', '=', id).executeTakeFirst();
    if (!p || p.status !== 'active') fail(404, 'NOT_FOUND');
    const blocked = await isBlockedEither(c.playerId, id);
    const s = await currentSeason(c.cfg);
    const [lo, ls, clan, stars, best, badges, friend, reqOut, reqIn] = await Promise.all([
      getLoadout(id),
      db.selectFrom('league_state').select(['league', 'division']).where('player_id', '=', id).where('season_id', '=', s.id).executeTakeFirst(),
      db.selectFrom('clan_members').innerJoin('clans', 'clans.id', 'clan_members.clan_id').select(['clans.id', 'clans.name', 'clans.tag']).where('clan_members.player_id', '=', id).executeTakeFirst(),
      db.selectFrom('tour_stars').select(sql<number>`coalesce(sum(stars),0)`.as('n')).where('player_id', '=', id).executeTakeFirstOrThrow(),
      db.selectFrom('best_times').select(['track_id', 'best_ms']).where('player_id', '=', id).orderBy('set_at', 'desc').limit(10).execute(),
      db.selectFrom('achievements').select('badge').where('player_id', '=', id).execute(),
      areFriends(c.playerId, id),
      db.selectFrom('friend_requests').select('from_id').where('from_id', '=', c.playerId).where('to_id', '=', id).executeTakeFirst(),
      db.selectFrom('friend_requests').select('from_id').where('from_id', '=', id).where('to_id', '=', c.playerId).executeTakeFirst(),
    ]);
    const settings = await db.selectFrom('player_settings').select('dm_policy').where('player_id', '=', id).executeTakeFirst();
    // A friend in a Friends room can be joined straight from the friends list.
    let roomCode: string | null = null;
    if (friend && !blocked) {
      const pr = await vk().hgetall(`presence:${id}`);
      if (pr.state === 'room' && pr.roomId) roomCode = await vk().get(`roomcodeby:${pr.roomId}`);
    }
    return {
      id,
      roomCode,
      displayName: p.display_name as string,
      level: Number(p.level),
      prestige: Number(p.prestige),
      loadout: lo,
      league: ls ? { league: ls.league as League, division: Number(ls.division) } : null,
      clan: clan ? { id: clan.id as string, name: clan.name as string, tag: clan.tag as string } : null,
      stats: blocked ? { races: 0, wins: 0, podiums: 0, stars: 0 } : { races: Number(p.races_total), wins: Number(p.wins_total), podiums: Number(p.podiums_total), stars: Number(stars.n) },
      bestTimes: blocked ? [] : best.filter((b) => TRACK_INDEX.some((t) => t.id === b.track_id)).map((b) => ({ trackId: b.track_id as string, ms: Number(b.best_ms) })),
      badges: blocked ? [] : badges.map((b) => b.badge as string),
      isFriend: friend,
      blocked,
      canMessage: friend && !blocked && settings?.dm_policy !== 'nobody',
      friendRequestPending: reqOut ? 'sent' : reqIn ? 'received' : 'none',
    };
  });

  // ---------- Clans ----------
  app.get('/v1/clans/search', { schema: { querystring: T.Object({ q: T.Optional(T.String({ maxLength: 20 })) }) } }, async (req) => {
    const c = ctx(req);
    const q = (req.query as { q?: string }).q?.trim().toLowerCase();
    const p = await getDb().selectFrom('players').select(['level', 'country']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    let query = getDb()
      .selectFrom('clans')
      .leftJoin('clan_members', 'clan_members.clan_id', 'clans.id')
      .select(['clans.id', 'clans.name', 'clans.tag', 'clans.level', 'clans.join_rule', 'clans.min_level', 'clans.emblem', 'clans.country', 'clans.weekly_points', sql<number>`count(clan_members.player_id)`.as('members')])
      .where('clans.status', '=', 'active')
      .groupBy('clans.id')
      .limit(30);
    if (q) query = query.where((eb) => eb.or([eb('clans.name_lower', 'like', `%${q.replace(/[%_\\]/g, '')}%`), eb(sql`lower(clans.tag)`, '=', q)]));
    else query = query.where('clans.min_level', '<=', Number(p.level)).where('clans.join_rule', '!=', 'invite').orderBy(sql`clans.country = ${p.country}`, 'desc').orderBy('clans.weekly_points', 'desc');
    const rows = await query.execute();
    return { items: rows.map((r) => ({ id: r.id, name: r.name, tag: r.tag, level: Number(r.level), joinRule: r.join_rule, minLevel: Number(r.min_level), emblem: typeof r.emblem === 'string' ? JSON.parse(r.emblem) : r.emblem, country: r.country, members: Number(r.members), max: CLAN_MAX })) };
  });

  app.post('/v1/clans', { config: { rate: 'clanCreate' }, schema: { body: ClanCreateBody } }, async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const b = req.body as { name: string; tag: string; description: string; emblem: object; joinRule: string; minLevel: number };
    const p = await getDb().selectFrom('players').select(['level', 'country']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (Number(p.level) < c.cfg.levels.unlocks.clans) fail(403, 'LOCKED_LEVEL', '', { level: c.cfg.levels.unlocks.clans });
    if (!/^[\p{L}\p{N} _'-]{3,20}$/u.test(b.name.trim())) fail(400, 'NAME_INVALID');
    await checkClanText(b.name, b.tag, b.description);
    const id = await getDb().transaction().execute(async (tx) => {
      if (await tx.selectFrom('clan_members').select('clan_id').where('player_id', '=', c.playerId).executeTakeFirst()) fail(409, 'ALREADY_IN_CLAN');
      const taken = await tx.selectFrom('clans').select('id').where('name_lower', '=', b.name.trim().toLowerCase()).executeTakeFirst();
      if (taken) fail(409, 'NAME_TAKEN');
      const row = await tx
        .insertInto('clans')
        .values({ name: b.name.trim(), name_lower: b.name.trim().toLowerCase(), tag: b.tag.toUpperCase(), description: b.description.trim(), emblem: JSON.stringify(b.emblem), join_rule: b.joinRule, min_level: b.minLevel, country: p.country })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx.insertInto('clan_members').values({ clan_id: row.id, player_id: c.playerId, role: 'leader' }).execute();
      return row.id as string;
    });
    return clanDto(id, c.playerId);
  });

  app.get('/v1/clans/:id', async (req) => clanDto((req.params as { id: string }).id, ctx(req).playerId));

  app.patch('/v1/clans/:id', { schema: { body: ClanPatchBody } }, async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const b = req.body as Partial<{ name: string; tag: string; description: string; emblem: object; joinRule: string; minLevel: number }>;
    const m = await getDb().selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!m || (m.role !== 'leader' && m.role !== 'officer')) fail(403, 'CLAN_ROLE');
    if ((b.name || b.tag) && m.role !== 'leader') fail(403, 'CLAN_ROLE');
    await checkClanText(b.name, b.tag, b.description);
    const set: Record<string, unknown> = {};
    if (b.name) {
      set.name = b.name.trim();
      set.name_lower = b.name.trim().toLowerCase();
    }
    if (b.tag) set.tag = b.tag.toUpperCase();
    if (b.description !== undefined) set.description = b.description.trim();
    if (b.emblem) set.emblem = JSON.stringify(b.emblem);
    if (b.joinRule) set.join_rule = b.joinRule;
    if (b.minLevel) set.min_level = b.minLevel;
    try {
      if (Object.keys(set).length) await getDb().updateTable('clans').set(set).where('id', '=', id).execute();
    } catch {
      fail(409, 'NAME_TAKEN');
    }
    await vk().publish('rt:clan', JSON.stringify({ clanId: id }));
    return clanDto(id, c.playerId);
  });

  app.post('/v1/clans/:id/join', async (req) => {
    const c = ctx(req);
    await requireOnline(c);
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const p = await db.selectFrom('players').select(['level', 'display_name']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (Number(p.level) < c.cfg.levels.unlocks.clans) fail(403, 'LOCKED_LEVEL');
    return db.transaction().execute(async (tx) => {
      const cl = await tx.selectFrom('clans').selectAll().where('id', '=', id).where('status', '=', 'active').forUpdate().executeTakeFirst();
      if (!cl) fail(404, 'NOT_FOUND');
      if (await tx.selectFrom('clan_members').select('clan_id').where('player_id', '=', c.playerId).executeTakeFirst()) fail(409, 'ALREADY_IN_CLAN');
      if (Number(p.level) < Number(cl.min_level)) fail(403, 'LOCKED_LEVEL', '', { level: Number(cl.min_level) });
      const n = await tx.selectFrom('clan_members').select(sql<number>`count(*)`.as('n')).where('clan_id', '=', id).executeTakeFirstOrThrow();
      if (Number(n.n) >= CLAN_MAX) fail(409, 'CLAN_FULL');
      const invited = await tx.selectFrom('clan_requests').select('kind').where('clan_id', '=', id).where('player_id', '=', c.playerId).where('kind', '=', 'invite').executeTakeFirst();
      if (cl.join_rule === 'open' || invited) {
        await tx.insertInto('clan_members').values({ clan_id: id, player_id: c.playerId, role: 'member' }).execute();
        await tx.deleteFrom('clan_requests').where('player_id', '=', c.playerId).execute();
        await vk().publish('rt:clan', JSON.stringify({ clanId: id }));
        return { status: 'joined' };
      }
      if (cl.join_rule === 'invite') fail(403, 'FORBIDDEN', 'invite only');
      await tx.insertInto('clan_requests').values({ clan_id: id, player_id: c.playerId, kind: 'request' }).onConflict((oc) => oc.columns(['clan_id', 'player_id', 'kind']).doNothing()).execute();
      const officers = await tx.selectFrom('clan_members').select('player_id').where('clan_id', '=', id).where('role', 'in', ['leader', 'officer']).execute();
      for (const o of officers) void toPlayer(o.player_id as string, { t: 'clan.update', d: { clanId: id } });
      return { status: 'requested' };
    });
  });

  app.post('/v1/clans/:id/invite', { schema: { body: PartyInviteBody } }, async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const other = (req.body as { playerId: string }).playerId;
    const m = await getDb().selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!m || m.role === 'member') fail(403, 'CLAN_ROLE');
    if (await isBlockedEither(c.playerId, other)) fail(403, 'BLOCKED');
    await getDb().insertInto('clan_requests').values({ clan_id: id, player_id: other, kind: 'invite' }).onConflict((oc) => oc.columns(['clan_id', 'player_id', 'kind']).doNothing()).execute();
    const cl = await getDb().selectFrom('clans').select('name').where('id', '=', id).executeTakeFirstOrThrow();
    await sendInbox({ playerId: other, type: 'social', titleKey: 'inbox.clan_invite.title', bodyKey: 'inbox.clan_invite.body', params: { clan: cl.name }, action: { kind: 'clan_invite', ref: id } });
    return { ok: true };
  });

  app.post('/v1/clans/:id/leave', async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    await getDb().transaction().execute((tx) => leaveClan(tx, c.playerId));
    await vk().publish('rt:clan', JSON.stringify({ clanId: id }));
    return { ok: true };
  });

  app.post('/v1/clans/:id/requests/:playerId/:action', async (req) => {
    const c = ctx(req);
    const { id, playerId, action } = req.params as { id: string; playerId: string; action: string };
    if (action !== 'accept' && action !== 'decline') fail(404, 'NOT_FOUND');
    const db = getDb();
    const m = await db.selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!m || m.role === 'member') fail(403, 'CLAN_ROLE');
    await db.transaction().execute(async (tx) => {
      const r = await tx.selectFrom('clan_requests').select('player_id').where('clan_id', '=', id).where('player_id', '=', playerId).where('kind', '=', 'request').executeTakeFirst();
      if (!r) fail(404, 'NOT_FOUND');
      await tx.deleteFrom('clan_requests').where('clan_id', '=', id).where('player_id', '=', playerId).execute();
      if (action === 'accept') {
        if (await tx.selectFrom('clan_members').select('clan_id').where('player_id', '=', playerId).executeTakeFirst()) fail(409, 'ALREADY_IN_CLAN');
        const n = await tx.selectFrom('clan_members').select(sql<number>`count(*)`.as('n')).where('clan_id', '=', id).executeTakeFirstOrThrow();
        if (Number(n.n) >= CLAN_MAX) fail(409, 'CLAN_FULL');
        await tx.insertInto('clan_members').values({ clan_id: id, player_id: playerId, role: 'member' }).execute();
      }
    });
    void toPlayer(playerId, { t: 'clan.update', d: { clanId: id } });
    return clanDto(id, c.playerId);
  });

  app.post('/v1/clans/:id/members/:playerId/role', { schema: { body: ClanRoleBody } }, async (req) => {
    const c = ctx(req);
    const { id, playerId } = req.params as { id: string; playerId: string };
    const role = (req.body as { role: string }).role;
    const db = getDb();
    await db.transaction().execute(async (tx) => {
      const me = await tx.selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
      if (me?.role !== 'leader') fail(403, 'CLAN_ROLE');
      const t = await tx.selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', playerId).executeTakeFirst();
      if (!t) fail(404, 'NOT_IN_CLAN');
      if (role === 'officer') {
        const n = await tx.selectFrom('clan_members').select(sql<number>`count(*)`.as('n')).where('clan_id', '=', id).where('role', '=', 'officer').executeTakeFirstOrThrow();
        if (Number(n.n) >= OFFICERS_MAX) fail(409, 'LIMIT_REACHED');
      }
      if (role === 'leader') await tx.updateTable('clan_members').set({ role: 'officer' }).where('clan_id', '=', id).where('player_id', '=', c.playerId).execute();
      await tx.updateTable('clan_members').set({ role }).where('clan_id', '=', id).where('player_id', '=', playerId).execute();
    });
    await vk().publish('rt:clan', JSON.stringify({ clanId: id }));
    return clanDto(id, c.playerId);
  });

  app.post('/v1/clans/:id/members/:playerId/kick', async (req) => {
    const c = ctx(req);
    const { id, playerId } = req.params as { id: string; playerId: string };
    const db = getDb();
    const me = await db.selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    const t = await db.selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', playerId).executeTakeFirst();
    if (!me || !t) fail(404, 'NOT_IN_CLAN');
    const rank = { leader: 2, officer: 1, member: 0 } as Record<string, number>;
    if (rank[me.role as string]! <= rank[t.role as string]! || me.role === 'member') fail(403, 'CLAN_ROLE');
    await db.deleteFrom('clan_members').where('clan_id', '=', id).where('player_id', '=', playerId).execute();
    void toPlayer(playerId, { t: 'clan.update', d: { clanId: id } });
    await vk().publish('rt:clan', JSON.stringify({ clanId: id }));
    return clanDto(id, c.playerId);
  });

  // Inactive leader: an officer can claim leadership after 14 days without a session.
  app.post('/v1/clans/:id/claim-leader', async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const me = await db.selectFrom('clan_members').select('role').where('clan_id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (me?.role !== 'officer') fail(403, 'CLAN_ROLE');
    const leader = await db.selectFrom('clan_members').innerJoin('players', 'players.id', 'clan_members.player_id').select(['players.id', 'players.last_seen_at']).where('clan_members.clan_id', '=', id).where('clan_members.role', '=', 'leader').executeTakeFirst();
    if (leader && leader.last_seen_at && Date.now() - new Date(leader.last_seen_at as Date).getTime() < 14 * 86400_000) fail(409, 'NOT_READY');
    await db.transaction().execute(async (tx) => {
      if (leader) await tx.updateTable('clan_members').set({ role: 'officer' }).where('clan_id', '=', id).where('player_id', '=', leader.id).execute();
      await tx.updateTable('clan_members').set({ role: 'leader' }).where('clan_id', '=', id).where('player_id', '=', c.playerId).execute();
    });
    return clanDto(id, c.playerId);
  });

  // ---------- Chat history ----------
  app.get('/v1/chat/:channel', { schema: { querystring: T.Object({ before: T.Optional(T.String({ maxLength: 20 })) }) } }, async (req): Promise<{ items: ChatMessageDto[] }> => {
    const c = ctx(req);
    const channel = (req.params as { channel: string }).channel;
    const before = (req.query as { before?: string }).before;
    await assertChannelAccess(c, channel);
    const limit = channel.startsWith('dm:') ? 200 : channel.startsWith('clan:') ? 500 : 100;
    let q = getDb()
      .selectFrom('chat_messages')
      .leftJoin('players', 'players.id', 'chat_messages.sender')
      .leftJoin('loadouts', 'loadouts.player_id', 'chat_messages.sender')
      .select(['chat_messages.id', 'chat_messages.channel', 'chat_messages.sender', 'chat_messages.body', 'chat_messages.quick_id', 'chat_messages.created_at', 'players.display_name', 'players.status', 'loadouts.frame'])
      .where('chat_messages.channel', '=', channel)
      .where('chat_messages.deleted_by', 'is', null)
      .orderBy('chat_messages.id', 'desc')
      .limit(Math.min(limit, 100));
    if (before && /^\d+$/.test(before)) q = q.where('chat_messages.id', '<', before);
    const rows = await q.execute();
    const hidden = new Set([...(await vk().smembers(`blocks:${c.playerId}`)), ...(await vk().smembers(`mutes:${c.playerId}`))]);
    const banned = new Set<string>();
    for (const r of rows) {
      if (r.sender && !banned.has(r.sender as string) && hasKind(await activeSanctions(r.sender as string), 'perm_ban')) banned.add(r.sender as string);
    }
    if (channel.startsWith('dm:')) await vk().hdel(`dmunread:${c.playerId}`, channel.split(':').find((x) => x !== 'dm' && x !== c.playerId) ?? '');
    return {
      items: rows
        .filter((r) => !hidden.has(r.sender as string) && !banned.has(r.sender as string) && r.status !== 'deleted')
        .reverse()
        .map((r) => ({
          id: String(r.id),
          channel: r.channel as string,
          from: { id: (r.sender as string) ?? '', name: (r.display_name as string) ?? '', frame: (r.frame as string) ?? null },
          body: (r.body as string) ?? undefined,
          quickId: r.quick_id === null ? undefined : Number(r.quick_id),
          ts: new Date(r.created_at as Date).toISOString(),
        })),
    };
  });
}

/** Channel membership rules shared with the realtime service (Backend spec, Chat channels). */
export async function assertChannelAccess(c: Ctx, channel: string): Promise<void> {
  const caps = capabilities(await loadGateInput(c.playerId), c.cfg);
  if (!caps.online) fail(403, caps.limitedMode ? 'CONSENT_PENDING' : 'CHAT_PARENT_OFF');
  if (channel === 'global') {
    if (!c.cfg.client.switches.chatGlobal) fail(503, 'FEATURE_OFF');
    return;
  }
  if (channel.startsWith('region:')) {
    const p = await getDb().selectFrom('players').select('country').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (channel !== `region:${p.country}`) fail(403, 'FORBIDDEN');
    if (!c.cfg.client.switches.chatRegional) fail(503, 'FEATURE_OFF');
    return;
  }
  if (channel.startsWith('clan:')) {
    const m = await getDb().selectFrom('clan_members').select('clan_id').where('player_id', '=', c.playerId).executeTakeFirst();
    if (!m || channel !== `clan:${m.clan_id}`) fail(403, 'NOT_IN_CLAN');
    return;
  }
  if (channel.startsWith('dm:')) {
    const [, a, b] = channel.split(':');
    if (!a || !b || (a !== c.playerId && b !== c.playerId) || channel !== dmChannel(a, b)) fail(403, 'FORBIDDEN');
    return;
  }
  fail(404, 'NOT_FOUND');
}

async function partyView(id: string) {
  const p = await vk().hgetall(`party:${id}`);
  if (!p.leader) return null;
  const members = JSON.parse(p.members ?? '[]') as string[];
  const rows = members.length ? await getDb().selectFrom('players').select(['id', 'display_name']).where('id', 'in', members).execute() : [];
  return { partyId: id, leaderId: p.leader, members: members.map((m) => ({ id: m, name: (rows.find((r) => r.id === m)?.display_name as string) ?? '' })), queued: p.queued === '1' };
}

async function broadcastParty(id: string): Promise<void> {
  const v = await partyView(id);
  if (!v) return;
  for (const m of v.members) void toPlayer(m.id, { t: 'party.update', d: v });
}

export async function leaveParty(playerId: string, id: string): Promise<void> {
  const p = await vk().hgetall(`party:${id}`);
  await vk().del(`partyof:${playerId}`);
  if (!p.leader) return;
  const members = (JSON.parse(p.members ?? '[]') as string[]).filter((m) => m !== playerId);
  if (members.length < 1) {
    await vk().del(`party:${id}`);
    return;
  }
  // The longest-present member becomes leader.
  await vk().hset(`party:${id}`, { members: JSON.stringify(members), leader: p.leader === playerId ? members[0]! : p.leader });
  void toPlayer(playerId, { t: 'party.update', d: null });
  await broadcastParty(id);
}

async function leavePartyWith(a: string, b: string): Promise<void> {
  const pa = await vk().get(`partyof:${a}`);
  const pb = await vk().get(`partyof:${b}`);
  if (pa && pa === pb) await leaveParty(a, pa);
}
