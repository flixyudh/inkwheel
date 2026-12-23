import type { GameConfig } from '@inkwheel/config';
import { useApi } from './hooks.js';

/** The live game config's public part (prices, limits, switches); refreshed on config.changed. */
export function useGameConfig(): Omit<GameConfig, 'moderation' | 'experiments'> | undefined {
  return useApi<{ version: number; config: Omit<GameConfig, 'moderation' | 'experiments'> }>('/v1/config', { staleTime: 300_000 }).data?.config;
}
