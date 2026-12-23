/**
 * Deterministic maths. The simulation never calls Math.sin, Math.cos, Math.atan2 or other
 * transcendental functions, because their results differ between JavaScript engines.
 * Only +, -, *, / and Math.sqrt (correctly rounded by IEEE 754) are used here.
 */
const PI = 3.141592653589793;
const TWO_PI = 6.283185307179586;
const HALF_PI = 1.5707963267948966;

/** Wraps an angle into [-PI, PI]. */
export function wrapAngle(a: number): number {
  if (a > PI || a < -PI) {
    const k = Math.floor((a + PI) / TWO_PI);
    a = a - k * TWO_PI;
  }
  return a;
}

/** sin on [-PI, PI] by range reduction to [-PI/2, PI/2] and a degree-11 Taylor polynomial. */
export function dsin(a: number): number {
  let x = wrapAngle(a);
  if (x > HALF_PI) x = PI - x;
  else if (x < -HALF_PI) x = -PI - x;
  const x2 = x * x;
  const p = 1 / 6227020800;
  let r = -1 / 39916800 + x2 * p;
  r = 1 / 362880 + x2 * r;
  r = -1 / 5040 + x2 * r;
  r = 1 / 120 + x2 * r;
  r = -1 / 6 + x2 * r;
  r = 1 + x2 * r;
  return x * r;
}

export function dcos(a: number): number {
  return dsin(a + HALF_PI);
}

/** atan on [-1, 1] with a minimax-style polynomial, then extended. Error below 1e-6 rad. */
function datanUnit(z: number): number {
  // Range-reduce with atan(z) = 2*atan(z / (1 + sqrt(1 + z^2))) for better accuracy.
  const zr = z / (1 + Math.sqrt(1 + z * z));
  const z2 = zr * zr;
  // Taylor series of atan on |zr| <= 0.4143
  let s = 0;
  let term = zr;
  let k = 1;
  for (let i = 0; i < 12; i++) {
    s += term / k;
    term = -term * z2;
    k += 2;
  }
  return 2 * s;
}

export function datan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let r: number;
  if (ax >= ay) {
    r = datanUnit(ay / ax);
  } else {
    r = HALF_PI - datanUnit(ax / ay);
  }
  if (x < 0) r = PI - r;
  if (y < 0) r = -r;
  return r;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export const DPI = PI;
