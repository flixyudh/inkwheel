import { readFileSync } from 'node:fs';
import type { Track } from '@inkwheel/sim';

const cache = new Map<string, Track>();

/** Loads a track's data file on the server (the client fetches the same JSON from the CDN). */
export function loadTrack(id: string): Track {
  if (!/^w\d{2}t[1-5]$/.test(id)) throw new Error(`bad track id ${id}`);
  let t = cache.get(id);
  if (!t) {
    t = JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')) as Track;
    cache.set(id, t);
  }
  return t;
}
