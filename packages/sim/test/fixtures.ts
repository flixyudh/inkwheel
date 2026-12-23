import type { Track, Piece, Zone } from '../src/track.js';

/** Builds a small test track from sections. */
export function makeTrack(sections: ('flat' | 'stairs' | 'water' | 'mud' | 'ice' | 'bounce' | 'gap')[], len = 40): Track {
  const pieces: Piece[] = [];
  const zones: Zone[] = [];
  let x = 0;
  let y = 0;
  const ground: number[] = [-20, 0, 0, 0];
  const flush = (surface: Piece['surface'] = 'road') => {
    if (ground.length >= 4) pieces.push({ pts: ground.splice(0), surface });
  };
  for (const s of sections) {
    if (s === 'flat') {
      x += len;
      ground.push(x, y);
    } else if (s === 'stairs') {
      for (let i = 0; i < 10; i++) {
        ground.push(x, y + 0.45);
        y += 0.45;
        x += 1.2;
        ground.push(x, y);
      }
      x += 5;
      ground.push(x, y);
    } else if (s === 'water') {
      // Basin 3 m deep, 30 m long.
      ground.push(x + 1, y - 3, x + 31, y - 3, x + 32, y);
      zones.push({ kind: 'water', x0: x, x1: x + 32, y0: y - 3.5, y1: y - 0.3 });
      x += 32;
      ground.push(x + 5, y);
      x += 5;
    } else if (s === 'mud') {
      flush();
      ground.push(x, y, x, y - 1, x + 30, y - 1, x + 30, y);
      zones.push({ kind: 'mud', x0: x, x1: x + 30, y0: y - 1.2, y1: y });
      x += 30;
      flush('mud');
      ground.push(x, y);
    } else if (s === 'ice') {
      flush();
      ground.push(x, y, x + 40, y);
      x += 40;
      flush('ice');
      ground.push(x, y);
    } else if (s === 'bounce') {
      flush();
      ground.push(x, y, x + 6, y);
      x += 6;
      flush('bounce');
      ground.push(x, y);
    } else if (s === 'gap') {
      flush();
      x += 3.2;
      ground.push(x, y);
    }
  }
  x += 20;
  ground.push(x, y);
  flush();
  return {
    id: 'test',
    worldId: 0,
    index: 0,
    name: 'Test',
    targetMs: 60000,
    start: { x: 0, y: 1.3 },
    finishX: x - 10,
    killY: -30,
    pieces,
    zones,
    movers: [],
    checkpoints: [{ x: 20, sx: 20, sy: 1.5 }],
    hints: [],
    decorations: [],
  };
}
