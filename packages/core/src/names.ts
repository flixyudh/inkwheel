import { getDb } from '@inkwheel/db';
import { vk } from './valkey.js';

/** Backend spec: normalise before matching banned words. */
export function normalizeForBannedWords(s: string): string {
  let t = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const map: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };
  t = t.replace(/[013457@$]/g, (c) => map[c] ?? c);
  t = t.replace(/[^a-z]/g, '');
  t = t.replace(/(.)\1+/g, '$1');
  return t;
}

/** Words split on separators, normalised, for whole-word matches. */
function words(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[\s_\-.,!?]+/)
    .map(normalizeForBannedWords)
    .filter(Boolean);
}

export interface BannedEntry {
  word: string;
  match: 'contains' | 'whole';
  lang: string;
}

let cache: { at: number; list: BannedEntry[] } | null = null;

export async function bannedWords(): Promise<BannedEntry[]> {
  if (cache && Date.now() - cache.at < 30000) return cache.list;
  const rows = await getDb().selectFrom('banned_words').select(['word', 'match', 'lang']).execute();
  cache = { at: Date.now(), list: rows as BannedEntry[] };
  return cache.list;
}

export function invalidateBannedWords(): void {
  cache = null;
}

export function findBannedWord(text: string, list: BannedEntry[]): BannedEntry | null {
  const flat = normalizeForBannedWords(text);
  const ws = new Set(words(text));
  for (const e of list) {
    const w = normalizeForBannedWords(e.word);
    if (!w) continue;
    if (e.match === 'contains' && flat.includes(w)) return e;
    if (e.match === 'whole' && ws.has(w)) return e;
  }
  return null;
}

export const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export type NameCheck = { ok: true } | { ok: false; code: 'NAME_INVALID' | 'NAME_BANNED_WORD' | 'NAME_TAKEN' };

export async function checkDisplayName(name: string, selfId?: string): Promise<NameCheck> {
  if (!NAME_RE.test(name)) return { ok: false, code: 'NAME_INVALID' };
  if (findBannedWord(name, await bannedWords())) return { ok: false, code: 'NAME_BANNED_WORD' };
  const row = await getDb().selectFrom('players').select('id').where('name_lower', '=', name.toLowerCase()).executeTakeFirst();
  if (row && row.id !== selfId) return { ok: false, code: 'NAME_TAKEN' };
  return { ok: true };
}

/** Generated names for new guests and name resets: Racer plus digits, never colliding. */
export async function generateName(): Promise<string> {
  const db = getDb();
  for (let i = 0; i < 20; i++) {
    const adj = ['Swift', 'Inky', 'Lucky', 'Brave', 'Sunny', 'Zippy', 'Bold', 'Happy', 'Turbo', 'Comet'][Math.floor(Math.random() * 10)];
    const noun = ['Racer', 'Rider', 'Wheel', 'Doodle', 'Roller', 'Spinner'][Math.floor(Math.random() * 6)];
    const n = `${adj}${noun}${Math.floor(Math.random() * 9000 + 1000)}`;
    const taken = await db.selectFrom('players').select('id').where('name_lower', '=', n.toLowerCase()).executeTakeFirst();
    if (!taken) return n;
  }
  return `Racer${Date.now() % 100000000}`;
}

/** Cached at the edge of a request: is the name free right now (live name check, 30/min). */
export async function nameCheckRateOk(playerId: string): Promise<boolean> {
  const k = `rl:namecheck:${playerId}`;
  const n = await vk().incr(k);
  if (n === 1) await vk().expire(k, 60);
  return n <= 30;
}
