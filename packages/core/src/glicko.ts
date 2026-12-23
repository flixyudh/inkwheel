/**
 * Glicko-2 (Glickman), used per mode family. An 8-racer result is scored as 7 head-to-head
 * results; results against bots count at half weight. Server-side only (Math functions allowed).
 */
export interface Rating {
  rating: number;
  rd: number;
  vol: number;
}
export interface Opponent extends Rating {
  score: 0 | 0.5 | 1;
  weight: number;
}

const SCALE = 173.7178;
const TAU = 0.5;

export function glicko2(p: Rating, opps: Opponent[]): Rating {
  if (!opps.length) {
    const phi = p.rd / SCALE;
    const phiStar = Math.sqrt(phi * phi + p.vol * p.vol);
    return { rating: p.rating, rd: Math.min(350, phiStar * SCALE), vol: p.vol };
  }
  const mu = (p.rating - 1500) / SCALE;
  const phi = p.rd / SCALE;
  const g = (ph: number) => 1 / Math.sqrt(1 + (3 * ph * ph) / (Math.PI * Math.PI));
  const E = (m: number, mj: number, phj: number) => 1 / (1 + Math.exp(-g(phj) * (m - mj)));
  let vInv = 0;
  let deltaSum = 0;
  for (const o of opps) {
    const mj = (o.rating - 1500) / SCALE;
    const phj = o.rd / SCALE;
    const e = E(mu, mj, phj);
    vInv += o.weight * g(phj) ** 2 * e * (1 - e);
    deltaSum += o.weight * g(phj) * (o.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;
  // Volatility update (Illinois algorithm).
  const a = Math.log(p.vol * p.vol);
  const f = (x: number) => (Math.exp(x) * (delta * delta - phi * phi - v - Math.exp(x))) / (2 * (phi * phi + v + Math.exp(x)) ** 2) - (x - a) / (TAU * TAU);
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  const sigma = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + sigma * sigma);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * deltaSum;
  return { rating: muNew * SCALE + 1500, rd: Math.max(30, Math.min(350, phiNew * SCALE)), vol: sigma };
}

/** Converts a finishing order into per-player opponent lists (bots at the given weight). */
export function opponentsFor(order: { id: string; isBot: boolean; rating: Rating }[], botWeight: number): Map<string, Opponent[]> {
  const out = new Map<string, Opponent[]>();
  for (let i = 0; i < order.length; i++) {
    const me = order[i]!;
    if (me.isBot) continue;
    const list: Opponent[] = [];
    for (let j = 0; j < order.length; j++) {
      if (i === j) continue;
      const o = order[j]!;
      list.push({ ...o.rating, score: i < j ? 1 : 0, weight: o.isBot ? botWeight : 1 });
    }
    out.set(me.id, list);
  }
  return out;
}
