import type { Badges, ChatMessageDto, InboxItem, Loadout, Mode, RaceResultDto, SanctionSummary, Wallet } from './api.js';

/* Room messages (Colyseus). Race inputs and snapshots are binary (see @inkwheel/sim inputlog). */

export type RoomPhase = 'filling' | 'lobby' | 'locked' | 'intro' | 'countdown' | 'racing' | 'wrapup' | 'results' | 'closed';

export interface SeatView {
  slot: number;
  playerId: string | null;
  name: string;
  isBot: boolean;
  connected: boolean;
  controller: 'player' | 'bot';
  loadout: Partial<Loadout>;
  league: { league: string; division: number } | null;
  clanTag: string | null;
  level: number;
  joinedAt: number;
  ready: boolean;
}

export interface RoomStateView {
  roomId: string;
  mode: Mode;
  phase: RoomPhase;
  trackId: string | null;
  seats: SeatView[];
  fillEndsAt: number | null;
  phaseEndsAt: number | null;
  serverTime: number;
  hostId: string | null;
  code: string | null;
  locked: boolean;
  botFill: boolean;
  botTier: string;
  raceId: string | null;
  seed: number | null;
  goAt: number | null;
  clanNight: boolean;
  /** Event twist the client applies to the track too (physics is the same for everyone). */
  twist: { gravityScale?: number; surface?: string; theme?: string; weather?: string } | null;
  /** The race's resolved weather (null = clear). Same numbers for everyone; the client applies `physics` to its track copy. */
  weather: { id: string; windDir: 1 | -1; physics: WeatherPhysicsView | null } | null;
  /** Friends rooms: what the host picked for the next race ('random', 'clear' or a weather id). */
  weatherPick: string;
  /** Friends rooms: the weather ids the host can choose from. */
  weatherOptions: string[];
}

export interface WeatherPhysicsView {
  id: string;
  frictionScale?: number;
  dragK?: number;
  windFx?: number;
  gustFx?: number;
  gustPeriod?: number;
}

export type ClientToRoom =
  | { t: 'room.ready' }
  | { t: 'race.leave' }
  | { t: 'race.emote'; d: { emoteId: string } }
  | { t: 'race.visibility'; d: { hidden: boolean } }
  | { t: 'room.chat'; d: { body?: string; quickId?: number } }
  | { t: 'room.host.track'; d: { trackId: string } }
  | { t: 'room.host.weather'; d: { weather: string } }
  | { t: 'room.host.botFill'; d: { on: boolean } }
  | { t: 'room.host.botTier'; d: { tier: string } }
  | { t: 'room.host.lock'; d: { locked: boolean } }
  | { t: 'room.host.kick'; d: { playerId: string } }
  | { t: 'room.host.start' }
  | { t: 'room.again' }
  | { t: 'race.ping'; d: { t: number } };

export interface RaceWheelMsg {
  tick: number;
  points: number[];
}

export type RoomToClient =
  | { t: 'room.state'; d: RoomStateView }
  | { t: 'race.wheelShape'; d: { seat: number; wheelId: number; points: number[] } }
  | { t: 'race.hash'; d: { tick: number; hash: number } }
  | { t: 'race.resync'; d: { tick: number; state: unknown; reason: 'late' | 'mismatch' | 'rejoin' } }
  | { t: 'race.wheelAck'; d: { tick: number; ok: boolean; appliedAt?: number; reason?: string } }
  | { t: 'race.finish'; d: { seat: number; place: number; ms: number } }
  | { t: 'race.emote'; d: { seat: number; emoteId: string } }
  | { t: 'race.results'; d: RaceResultDto }
  | { t: 'room.chat'; d: { from: { id: string; name: string }; body?: string; quickId?: number; ts: number } }
  | { t: 'room.kicked'; d: { reason: string } }
  | { t: 'room.closed'; d: { reason: string } }
  | { t: 'room.hostChanged'; d: { hostId: string; name: string } }
  | { t: 'room.error'; d: { code: string } }
  | { t: 'race.pong'; d: { t: number } };

/* Realtime socket (/rt): JSON envelopes { t, d }. */

export type ClientToRt =
  | { t: 'chat.send'; d: { channel: string; body?: string; quickId?: number; clientMsgId: string } }
  | { t: 'chat.subscribe'; d: { channel: string } }
  | { t: 'chat.unsubscribe'; d: { channel: string } }
  | { t: 'presence.set'; d: { state: 'menu' | 'queue' | 'race' | 'room'; roomId?: string } }
  | { t: 'ping' }
  | { t: 'auth'; d: { token: string } };

export type RtToClient =
  | { t: 'hello'; d: { playerId: string; serverTime: number } }
  | { t: 'pong'; d: { ts: number } }
  | { t: 'chat.message'; d: ChatMessageDto & { clientMsgId?: string } }
  | { t: 'chat.deleted'; d: { id: string; channel: string } }
  | { t: 'chat.error'; d: { clientMsgId?: string; code: string; until?: string } }
  | { t: 'presence.update'; d: { playerId: string; state: string; roomId?: string } }
  | { t: 'inbox.new'; d: InboxItem }
  | { t: 'badges'; d: Badges }
  | { t: 'wallet'; d: Wallet }
  | { t: 'order.granted'; d: { orderId: string; gems: number; amountIdr: number } }
  | { t: 'order.failed'; d: { orderId: string; reason: string } }
  | { t: 'invite.room'; d: { from: { id: string; name: string }; roomCode: string; expiresAt: string } }
  | { t: 'invite.party'; d: { from: { id: string; name: string }; partyId: string } }
  | { t: 'party.update'; d: { partyId: string; leaderId: string; members: { id: string; name: string }[]; queued: boolean } | null }
  | { t: 'party.queue'; d: { roomId: string; mode: Mode } }
  | { t: 'sanction'; d: SanctionSummary }
  | { t: 'maintenance'; d: { startsAt: string; endsAt: string; message: Record<string, string>; active: boolean } }
  | { t: 'session.replaced' }
  | { t: 'config.changed'; d: { version: number } }
  | { t: 'consent.changed'; d: { status: string; permissions: Record<string, boolean> } }
  | { t: 'popup'; d: { kind: string; priority: 0 | 1 | 2 | 3 | 4; payload: unknown; id: string } }
  | { t: 'friend.update' }
  | { t: 'clan.update'; d: { clanId: string } };
