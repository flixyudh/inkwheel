import { DEFAULT_CONFIG, type GameConfig } from '@inkwheel/config';
import type { WeatherPhysics } from '@inkwheel/sim';

/** The weather of one race, resolved once on the server and sent to every client with the room state. */
export interface ResolvedWeather {
  id: string;
  /** +1 pushes toward the finish (tailwind), -1 against the racers (headwind). */
  windDir: 1 | -1;
  /** The numbers the sim uses; null when the weather has no physics (clear, fog). */
  physics: WeatherPhysics | null;
}

export const CLEAR: ResolvedWeather = { id: 'clear', windDir: 1, physics: null };

type Mode = 'quick' | 'ranked' | 'friends' | 'event' | 'tour';

/** Cheap deterministic hash of an integer seed into [0, 1) (the race seed makes the roll reproducible). */
function unit(seed: number, salt: number): number {
  let h = Math.imul((seed | 0) ^ Math.imul(salt, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 2 ** 32;
}

const weatherCfg = (cfg: GameConfig) => cfg.weather ?? DEFAULT_CONFIG.weather;

/** The weather ids the config knows (the friends-room host picks from these). */
export function weatherIds(cfg: GameConfig): string[] {
  return Object.keys(weatherCfg(cfg).types);
}

/** A weighted roll for a world's Quick Play race. */
export function rollWeather(cfg: GameConfig, worldId: number, seed: number): string {
  const w = weatherCfg(cfg);
  const table = w.worldWeights[String(worldId)] ?? w.worldWeights.default ?? { clear: 1 };
  const entries = Object.entries(table).filter(([id, n]) => n > 0 && w.types[id]);
  const total = entries.reduce((a, [, n]) => a + n, 0);
  if (!total) return 'clear';
  let r = unit(seed, 1) * total;
  for (const [id, n] of entries) {
    r -= n;
    if (r < 0) return id;
  }
  return entries[entries.length - 1]![0];
}

/** Turns a weather id into the numbers the sim runs (null when it has no physics). */
export function weatherFor(cfg: GameConfig, id: string, seed: number): ResolvedWeather {
  const t = weatherCfg(cfg).types[id];
  if (!t) return CLEAR;
  const windDir: 1 | -1 = t.windDir === 'head' ? -1 : t.windDir === 'tail' ? 1 : unit(seed, 2) < 0.5 ? -1 : 1;
  const p: WeatherPhysics = { id };
  if (t.frictionScale !== 1) p.frictionScale = t.frictionScale;
  if (t.dragK) p.dragK = t.dragK;
  if (t.windFx) p.windFx = t.windFx * windDir;
  if (t.gustFx) {
    p.gustFx = t.gustFx * windDir;
    p.gustPeriod = t.gustPeriod;
  }
  return { id, windDir, physics: Object.keys(p).length > 1 ? p : null };
}

/**
 * Which weather a race runs in. Ranked and World Tour are always clear (times and stars stay comparable),
 * Quick Play rolls by world, an event sets its own, and a friends-room host picks (or asks for a random one).
 */
export function resolveWeather(opts: { cfg: GameConfig; mode: Mode; worldId: number; seed: number; eventWeather?: string | null; hostPick?: string | null }): ResolvedWeather {
  const { cfg, mode, worldId, seed } = opts;
  if (!weatherCfg(cfg).enabled || mode === 'ranked' || mode === 'tour') return CLEAR;
  let id: string | null | undefined = mode === 'event' ? opts.eventWeather : mode === 'friends' ? opts.hostPick : 'random';
  if (id === 'random') id = rollWeather(cfg, worldId, seed);
  return weatherFor(cfg, id ?? 'clear', seed);
}
