import { getDb } from '@inkwheel/db';
import type { Surface, Track } from '@inkwheel/sim';
import type { ResolvedWeather } from './weather.js';

export interface EventTwist {
  gravityScale?: number;
  surface?: Surface;
  /** Visual only (for example night); never changes physics. */
  theme?: string;
  /** Weather for the whole event: an id from config weather.types, or 'random' to roll one per race. Changes physics equally for everyone. */
  weather?: string;
}

export interface LiveEvent {
  id: string;
  kind: 'featured' | 'twist' | 'clan_weekend';
  tracks: string[];
  twist: EventTwist;
  status: string;
  startsAt: Date;
  endsAt: Date;
}

export async function loadEvent(id: string): Promise<LiveEvent | null> {
  const r = await getDb().selectFrom('events_live').selectAll().where('id', '=', id).executeTakeFirst();
  if (!r) return null;
  return {
    id: r.id as string,
    kind: r.kind as LiveEvent['kind'],
    tracks: r.tracks as string[],
    twist: (typeof r.twist === 'string' ? JSON.parse(r.twist) : r.twist) as EventTwist,
    status: r.status as string,
    startsAt: new Date(r.starts_at as Date),
    endsAt: new Date(r.ends_at as Date),
  };
}

/** An event that is running now (between its start and end, not cancelled). */
export async function activeEvent(id: string, now = new Date()): Promise<LiveEvent | null> {
  const e = await loadEvent(id);
  if (!e || e.startsAt > now || e.endsAt <= now || e.status === 'ended' || e.status === 'archived') return null;
  return e;
}

/** Applies an event's physics twist to a track; it changes the rules equally for every racer. */
export function applyTwist(track: Track, twist: EventTwist | null | undefined, weather?: ResolvedWeather | null): Track {
  if (!twist && !weather?.physics) return track;
  return {
    ...track,
    gravityScale: twist?.gravityScale ?? track.gravityScale,
    surfaceOverride: twist?.surface ?? track.surfaceOverride,
    ...(weather?.physics ? { weather: weather.physics } : {}),
  };
}
