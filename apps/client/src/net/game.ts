import { Client, type Room } from '@colyseus/sdk';
import { ApiFail, errorCopy, getToken } from './api.js';

/** The race server lives under /game on the same origin (Caddy strips the prefix). */
export const colyseus = new Client(`${location.protocol}//${location.host}/game`);

export interface SeatTicket {
  roomId: string;
  reservation: unknown;
  ticket: string;
}

async function call<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/game/iw/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${getToken() ?? ''}` }, body: JSON.stringify(body) });
  } catch {
    throw new ApiFail(0, 'NETWORK_OFFLINE', errorCopy('NETWORK_OFFLINE'));
  }
  const j = (await res.json().catch(() => ({}))) as T & { error?: { code: string } };
  if (!res.ok) {
    const code = j.error?.code ?? 'QUEUE_FAILED';
    throw new ApiFail(res.status, code, errorCopy(code), (j.error as { details?: Record<string, unknown> } | undefined)?.details);
  }
  return j;
}

export const game = {
  queue: (mode: 'quick' | 'ranked' | 'event', waitedMs: number, eventId?: string) => call<SeatTicket>('queue', { mode, waitedMs, eventId }),
  tour: (trackId: string, starGoal: 1 | 2 | 3) => call<SeatTicket>('tour', { trackId, starGoal }),
  createFriends: (clanNight = false) => call<SeatTicket & { code: string }>('friends/create', { clanNight }),
  joinFriends: (code: string) => call<SeatTicket>('friends/join', { code }),
  rejoin: () => call<SeatTicket | null>('rejoin', {}),
  partyTicket: () => call<SeatTicket>('party-ticket', {}),
  async join(t: SeatTicket): Promise<Room> {
    return colyseus.consumeSeatReservation(t.reservation as never);
  },
};
