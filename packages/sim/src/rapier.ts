import RAPIER from '@dimforge/rapier2d-deterministic-compat';

let ready = false;

/** Loads the deterministic Rapier build once. Must resolve before any RacerSim is created. */
export async function initRapier(): Promise<void> {
  if (ready) return;
  await RAPIER.init();
  ready = true;
}

export function getRapier(): typeof RAPIER {
  if (!ready) throw new Error('initRapier() must be awaited before using the simulation');
  return RAPIER;
}

export const RAPIER_VERSION = '0.21.0';
