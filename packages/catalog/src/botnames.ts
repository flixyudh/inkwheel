import { Prng } from '@inkwheel/sim/light';

const A = ['Zip', 'Doodle', 'Scribble', 'Inky', 'Loop', 'Rolly', 'Spin', 'Wobble', 'Squiggle', 'Turbo', 'Pip', 'Nibs', 'Swirl', 'Bolt', 'Pebble', 'Mango', 'Kopi', 'Bakso', 'Tempe', 'Sambal', 'Nugget', 'Pixel', 'Comet', 'Biscuit', 'Gecko', 'Koala', 'Rusa', 'Kancil', 'Merpati', 'Cicak'];
const B = ['Rider', 'Racer', 'Wheel', 'Dash', 'Rush', 'Drift', 'Roll', 'Zoom', 'Kid', 'Pro', 'Star', 'Boy', 'Girl', 'Man', 'Ace', 'Fox', 'Cat', 'Owl', 'Bean', 'Cake'];

/** The 2,000-name bot list, generated from fixed parts so every server builds the same list. */
export const BOT_NAMES: readonly string[] = (() => {
  const rng = new Prng(77);
  const out = new Set<string>();
  while (out.size < 2000) {
    const style = rng.int(0, 3);
    const a = rng.pick(A);
    const b = rng.pick(B);
    const n = rng.int(1, 999);
    const name = style === 0 ? `${a}${b}` : style === 1 ? `${a}_${n}` : style === 2 ? `${a}${b}${rng.int(1, 99)}` : `${b}${a}`;
    if (name.length >= 3 && name.length <= 16) out.add(name);
  }
  return [...out];
})();
