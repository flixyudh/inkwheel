/*
 * Everything in the sim that doesn't need the physics engine: constants, wheels, strokes, tracks,
 * bots' wheel choices, hashing and the snapshot format. The browser loads this up front and the
 * physics (RacerSim, initRapier) only when a race starts.
 */
export * from './constants.js';
export * from './detmath.js';
export * from './prng.js';
export * from './stroke.js';
export * from './track.js';
export * from './bot.js';
export * from './hash.js';
export * from './inputlog.js';
export * from './library.js';
export type { RacerState } from './racer.js';
