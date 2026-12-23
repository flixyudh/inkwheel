import { matchMaker } from '@colyseus/core';
import { TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import { activeConfig, activeSanctions, capabilities, activeEvent, currentMaintenance, hasKind, maintenanceAllowed, loadGateInput, randomCode, vk } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { ApiError, type Mode } from '@inkwheel/proto';
import { signTicket } from './tickets.js';

export interface SeatTicket {
  roomId: string;
  reservation: unknown;
  ticket: string;
}

async function reserve(room: Awaited<ReturnType<typeof matchMaker.getRoomById>>, playerId: string): Promise<SeatTicket> {
  const ticket = signTicket(room.roomId, playerId);
  const reservation = await matchMaker.reserveSeatFor(room, { ticket }, undefined);
  return { roomId: room.roomId, reservation, ticket };
}

async function gate(playerId: string, mode: Mode): Promise<{ level: number; rating: number; country: string }> {
  const { config } = await activeConfig();
  const m = await currentMaintenance();
  if (m?.active && !(await maintenanceAllowed(playerId))) throw new ApiError(503, 'MAINTENANCE');
  // No Ranked race may still be running when a window starts: Ranked stops 10 minutes before.
  if (m && !m.active && mode === 'ranked' && new Date(m.startsAt).getTime() - Date.now() < 10 * 60_000) throw new ApiError(503, 'MAINTENANCE');
  const p = await getDb().selectFrom('players').select(['level', 'country', 'status']).where('id', '=', playerId).executeTakeFirstOrThrow();
  if (p.status !== 'active') throw new ApiError(403, 'FORBIDDEN');
  const sanc = await activeSanctions(playerId);
  if (hasKind(sanc, 'temp_ban', 'perm_ban')) throw new ApiError(403, 'BANNED');
  const unlock = (config.levels.unlocks as Record<string, number>)[mode] ?? 1;
  if (Number(p.level) < unlock) throw new ApiError(403, 'LOCKED_LEVEL', '', { level: unlock });
  if (mode !== 'tour') {
    // Multiplayer needs online permission (and a granted parental consent for under-18s).
    const caps = capabilities(await loadGateInput(playerId), config);
    if (!caps.online) throw new ApiError(403, caps.limitedMode ? 'CONSENT_PENDING' : 'FORBIDDEN');
  }
  if (mode === 'ranked') {
    if (!config.client.switches.rankedQueue) throw new ApiError(503, 'FEATURE_OFF');
    if (hasKind(sanc, 'ranked_ban')) throw new ApiError(403, 'RANKED_BANNED');
    if (await vk().exists('ranked:frozen')) throw new ApiError(503, 'SEASON_ROLLOVER', 'Ranked reopens in a few minutes');
  }
  if (mode === 'friends' && !config.client.switches.friendsRooms) throw new ApiError(503, 'FEATURE_OFF');
  const family = mode === 'ranked' ? 'ranked' : 'casual';
  const r = await getDb().selectFrom('ratings').select('rating').where('player_id', '=', playerId).where('family', '=', family).executeTakeFirst();
  return { level: Number(p.level), rating: Number(r?.rating ?? 1500), country: p.country as string };
}

async function blockedSet(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const id of ids) {
    for (const b of await vk().smembers(`blocks:${id}`)) out.add(b);
  }
  if (ids.length) {
    const rows = await getDb().selectFrom('blocks').select('blocker').where('blocked', 'in', ids).execute();
    for (const r of rows) out.add(r.blocker as string);
  }
  return out;
}

/**
 * Quick, Ranked and Event matchmaking (Backend spec, Matchmaking): the open room whose average
 * rating is closest within a window that widens by 100 every 2 s of waiting, with seats for the
 * whole party and no blocked players. No match creates a room with its fill timer.
 */
export async function queue(playerId: string, mode: 'quick' | 'ranked' | 'event', waitedMs: number, eventId?: string): Promise<SeatTicket[]> {
  const { config } = await activeConfig();
  const me = await gate(playerId, mode);
  if (mode === 'event' && (!eventId || !(await activeEvent(eventId)))) throw new ApiError(404, 'NOT_FOUND', 'no such event is running');
  // Rolling queue-wait figure for the admin dashboard.
  if (waitedMs > 0) void vk().lpush('metrics:queue_waits', String(Math.round(waitedMs))).then(() => vk().ltrim('metrics:queue_waits', 0, 199));
  const region = config.matchmaking.regions[0] ?? 'sea';
  // A party queues as one unit: the leader queues for everyone.
  const partyId = await vk().get(`partyof:${playerId}`);
  let members = [playerId];
  if (partyId) {
    const p = await vk().hgetall(`party:${partyId}`);
    if (p.leader && p.leader !== playerId) throw new ApiError(409, 'QUEUE_FAILED', 'only the party leader can queue');
    members = JSON.parse(p.members ?? '[]') as string[];
    if (mode === 'ranked' && members.length > 2) throw new ApiError(409, 'QUEUE_FAILED', 'ranked parties are 2 players');
    for (const m of members) if (m !== playerId) await gate(m, mode);
  }
  let rating = me.rating;
  for (const m of members) {
    if (m === playerId) continue;
    const r = await getDb().selectFrom('ratings').select('rating').where('player_id', '=', m).where('family', '=', mode === 'ranked' ? 'ranked' : 'casual').executeTakeFirst();
    rating = Math.max(rating, Number(r?.rating ?? 1500));
  }
  const window = config.matchmaking.ratingWindowStart + config.matchmaking.ratingWindowStep * Math.floor(Math.max(0, waitedMs) / config.matchmaking.ratingWindowEveryMs);
  const blocked = await blockedSet(members);
  const cands = await vk().zrangebyscore(`mm:${mode}:${region}`, rating - window, rating + window, 'WITHSCORES');
  const scored: { id: string; d: number }[] = [];
  for (let i = 0; i < cands.length; i += 2) scored.push({ id: cands[i]!, d: Math.abs(Number(cands[i + 1]) - rating) });
  scored.sort((a, b) => a.d - b.d);
  for (const c of scored) {
    const room = await matchMaker.getRoomById(c.id).catch(() => undefined);
    if (!room || room.locked) {
      await vk().zrem(`mm:${mode}:${region}`, c.id);
      continue;
    }
    const meta = (room.metadata ?? {}) as { free?: number; players?: string[]; eventId?: string | null };
    if ((meta.free ?? 0) < members.length) continue;
    if ((meta.players ?? []).some((p) => blocked.has(p))) continue;
    if (mode === 'event' && meta.eventId !== (eventId ?? null)) continue;
    try {
      const out: SeatTicket[] = [];
      for (const m of members) out.push(await reserve(room, m));
      await notifyParty(members, playerId, out, mode);
      return out;
    } catch {
      continue;
    }
  }
  const room = await matchMaker.createRoom('race', { mode, region, avgRating: rating, eventId });
  const out: SeatTicket[] = [];
  for (const m of members) out.push(await reserve(room, m));
  await notifyParty(members, playerId, out, mode);
  return out;
}

async function notifyParty(members: string[], leader: string, tickets: SeatTicket[], mode: Mode): Promise<void> {
  const { toPlayer } = await import('@inkwheel/core');
  for (let i = 0; i < members.length; i++) {
    if (members[i] === leader) continue;
    await vk().set(`partyticket:${members[i]}`, JSON.stringify(tickets[i]), 'EX', 60);
    void toPlayer(members[i]!, { t: 'party.queue', d: { roomId: tickets[i]!.roomId, mode } });
  }
}

/** Party members fetch the seat their leader queued for them. */
export async function partyTicket(playerId: string): Promise<SeatTicket | null> {
  const raw = await vk().get(`partyticket:${playerId}`);
  if (!raw) return null;
  await vk().del(`partyticket:${playerId}`);
  return JSON.parse(raw) as SeatTicket;
}

export async function tour(playerId: string, trackId: string, starGoal: number): Promise<SeatTicket> {
  const t = TRACK_INDEX.find((x) => x.id === trackId);
  if (!t) throw new ApiError(404, 'NOT_FOUND');
  const me = await gate(playerId, 'tour');
  const w = WORLDS.find((x) => x.id === t.worldId)!;
  if (me.level < w.unlockLevel) throw new ApiError(403, 'LOCKED_LEVEL', '', { level: w.unlockLevel });
  const room = await matchMaker.createRoom('race', { mode: 'tour', region: 'solo', trackId, tourStarGoal: starGoal, avgRating: me.rating });
  return reserve(room, playerId);
}

export async function createFriendsRoom(playerId: string, clanNight: boolean): Promise<SeatTicket & { code: string }> {
  await gate(playerId, 'friends');
  let clanId: string | null = null;
  if (clanNight) {
    const m = await getDb().selectFrom('clan_members').select(['clan_id', 'role']).where('player_id', '=', playerId).executeTakeFirst();
    if (!m || m.role === 'member') throw new ApiError(403, 'CLAN_ROLE');
    clanId = m.clan_id as string;
  }
  let code = '';
  for (let i = 0; i < 20; i++) {
    const c = randomCode(6);
    if (await vk().set(`roomcode:${c}`, 'pending', 'EX', 6 * 3600, 'NX')) {
      code = c;
      break;
    }
  }
  if (!code) throw new ApiError(500, 'UNKNOWN');
  const room = await matchMaker.createRoom('race', { mode: 'friends', region: 'friends', hostId: playerId, code, clanNight: clanId });
  await vk().set(`roomcode:${code}`, room.roomId, 'EX', 6 * 3600);
  await vk().set(`roomcodeby:${room.roomId}`, code, 'EX', 6 * 3600);
  const t = await reserve(room, playerId);
  return { ...t, code };
}

export async function joinByCode(playerId: string, code: string): Promise<SeatTicket> {
  await gate(playerId, 'friends');
  const roomId = await vk().get(`roomcode:${code.toUpperCase()}`);
  if (!roomId || roomId === 'pending') throw new ApiError(404, 'ROOM_NOT_FOUND');
  const room = await matchMaker.getRoomById(roomId).catch(() => undefined);
  if (!room) throw new ApiError(404, 'ROOM_NOT_FOUND');
  const meta = (room.metadata ?? {}) as { players?: string[]; free?: number; phase?: string };
  if (meta.players?.includes(playerId)) return reserve(room, playerId);
  const r = await vk().hgetall(`room:${roomId}`);
  if (r.locked === '1') throw new ApiError(409, 'ROOM_LOCKED');
  if (meta.phase && meta.phase !== 'lobby') throw new ApiError(409, 'ROOM_LOCKED');
  if ((meta.free ?? 0) < 1) throw new ApiError(409, 'ROOM_FULL');
  const blocked = await blockedSet([playerId]);
  if ((meta.players ?? []).some((p) => blocked.has(p))) throw new ApiError(403, 'BLOCKED');
  return reserve(room, playerId);
}

/** Rejoin a running race after a drop: the seat is kept for the whole race. */
export async function rejoin(playerId: string): Promise<SeatTicket | null> {
  const raw = await vk().get(`activerace:${playerId}`);
  if (!raw) return null;
  const { roomId } = JSON.parse(raw) as { roomId: string };
  const room = await matchMaker.getRoomById(roomId).catch(() => undefined);
  if (!room) {
    await vk().del(`activerace:${playerId}`);
    return null;
  }
  return reserve(room, playerId);
}
