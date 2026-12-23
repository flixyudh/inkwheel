/** Fixed simulation constants. Changing any of these changes every replay, so they are not config. */
export const TICK_HZ = 60;
export const DT = 1 / 60;
/** Wheel points are integers on a 1/256 m grid. */
export const GRID = 256;
/** Farthest wheel point from the axle, in metres. */
export const WHEEL_REACH = 1.0;
export const WHEEL_REACH_Q = 256;
export const WHEEL_MAX_POINTS = 32;
export const WHEEL_MASS = 4;
export const CAPSULE_RADIUS = 0.08;
export const CHASSIS_MASS = 6;
export const GRAVITY = -9.81;
/** Motor: 3 turns per second, clockwise (forward along +x). */
export const MOTOR_TARGET_VEL = -3 * 2 * 3.141592653589793;
export const MOTOR_MAX_TORQUE = 110;
export const MOTOR_FACTOR = 40;
/** Upright spring on the chassis. */
export const UPRIGHT_K = 900;
export const UPRIGHT_D = 90;
/** Minimum stroke length, as a share of the pad diagonal. */
export const MIN_STROKE_SHARE = 0.15;
/** Normalised polyline length below which the server refuses a wheel (metres). */
export const MIN_WHEEL_LENGTH = 1.0;
/** Ticks between two wheel swaps (0.25 s). */
export const SWAP_COOLDOWN_TICKS = 15;
/** Ticks before a fallen racer respawns (1.5 s). */
export const RESPAWN_TICKS = 90;
/** Bot lookahead, metres. */
export const BOT_LOOKAHEAD = 30;
/** Late input tolerance, ticks (250 ms). */
export const INPUT_LATE_TICKS = 15;
export const INPUT_EARLY_TICKS = 15;
/** Snapshot every 6 ticks (10 Hz), hash every 60 ticks. */
export const SNAPSHOT_EVERY = 6;
export const HASH_EVERY = 60;
