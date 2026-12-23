import { DEFAULT_CONFIG } from '@inkwheel/config';
import { describe, expect, it } from 'vitest';
import { resolveWeather, rollWeather, weatherFor } from '../src/weather.js';

const cfg = DEFAULT_CONFIG;

describe('weather resolver', () => {
  it('keeps ranked and World Tour clear whatever else is asked', () => {
    for (const mode of ['ranked', 'tour'] as const) {
      expect(resolveWeather({ cfg, mode, worldId: 3, seed: 7, eventWeather: 'storm', hostPick: 'storm' }).id).toBe('clear');
    }
  });
  it('rolls the same weather for the same seed', () => {
    expect(rollWeather(cfg, 2, 1234)).toBe(rollWeather(cfg, 2, 1234));
  });
  it('lets a friends host pick, and an event set, its weather', () => {
    expect(resolveWeather({ cfg, mode: 'friends', worldId: 1, seed: 1, hostPick: 'snow' }).physics?.frictionScale).toBe(0.85);
    expect(resolveWeather({ cfg, mode: 'event', worldId: 1, seed: 1, eventWeather: 'rain' }).id).toBe('rain');
  });
  it('points a sandstorm into the racers and fog has no physics', () => {
    expect(weatherFor(cfg, 'sandstorm', 5).physics!.windFx).toBeLessThan(0);
    expect(weatherFor(cfg, 'fog', 5).physics).toBeNull();
  });
  it('can be switched off', () => {
    expect(resolveWeather({ cfg: { ...cfg, weather: { ...cfg.weather, enabled: false } }, mode: 'quick', worldId: 1, seed: 1 }).id).toBe('clear');
  });
});
