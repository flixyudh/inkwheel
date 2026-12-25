/** Particle and effect shapes on a 24 x 24 grid, shared by the card art (SVG) and the live preview (canvas textures). */
export interface Glyph {
  d: string;
  /** Stroke-only glyphs (snowflake). */
  line?: boolean;
  /** Draw a highlight arc (bubbles). */
  shine?: boolean;
}

export const GLYPHS: Record<string, Glyph> = {
  dots: { d: 'M12 4a8 8 0 1 0 .01 0z' },
  stars: { d: 'M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.7L12 17.6 6.1 20.8l1.3-6.7L2.5 9.5l6.6-.8z' },
  bubbles: { d: 'M12 3a9 9 0 1 0 .01 0z', shine: true },
  sparks: { d: 'M12 1.5c.9 5.3 2.7 8.1 10.5 10.5-7.8 2.4-9.6 5.2-10.5 10.5C11.1 17.2 9.3 14.4 1.5 12 9.3 9.6 11.1 6.8 12 1.5z' },
  leaves: { d: 'M4.5 19.5C3.5 9.5 9 3.5 20.5 3.5c.5 11.5-5.5 17-16 16z' },
  hearts: { d: 'M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z' },
  notes: { d: 'M9 4.5l11-2v12.2a3.2 3.2 0 1 1-2-2.9V6.4L11 7.7v10.2a3.2 3.2 0 1 1-2-2.9z' },
  smoke: { d: 'M7 19a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5 4.8 4.8 0 0 1 17.5 19z' },
  snow: { d: 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7', line: true },
  petals: { d: 'M12 2.5C17 6.5 17.5 15 12 21.5 6.5 15 7 6.5 12 2.5z' },
};

/** Burst effects: how each one flies. `n` pieces, speed in world units per second, gravity, life in seconds, and the glyph that makes the piece. */
export interface BurstSpec {
  glyph: string;
  n: number;
  speed: number;
  gravity: number;
  life: number;
  size: number;
  /** ring: pieces start on a circle and move outward flat; fan: upward cone; radial: all directions. */
  shape: 'ring' | 'fan' | 'radial';
  spin: number;
  second?: string;
}

export const BURSTS: Record<string, BurstSpec> = {
  ring: { glyph: 'ring', n: 18, speed: 2.4, gravity: 0, life: 0.9, size: 0.22, shape: 'ring', spin: 0 },
  confetti: { glyph: 'confetti', n: 36, speed: 3.6, gravity: 6, life: 1.4, size: 0.16, shape: 'fan', spin: 8 },
  splash: { glyph: 'drop', n: 26, speed: 3.2, gravity: 8, life: 1.1, size: 0.18, shape: 'fan', spin: 0 },
  zap: { glyph: 'bolt', n: 9, speed: 2.6, gravity: 0, life: 0.55, size: 0.5, shape: 'radial', spin: 0 },
  flower: { glyph: 'petals', n: 12, speed: 1.8, gravity: -0.4, life: 1.3, size: 0.34, shape: 'ring', spin: 3 },
  puff: { glyph: 'smoke', n: 10, speed: 1.2, gravity: -0.6, life: 1.2, size: 0.55, shape: 'radial', spin: 0 },
  shine: { glyph: 'sparks', n: 14, speed: 1.6, gravity: 0, life: 0.9, size: 0.42, shape: 'radial', spin: 1.5 },
  pop: { glyph: 'dots', n: 24, speed: 3, gravity: 2, life: 0.8, size: 0.26, shape: 'radial', spin: 0 },
};

/** Extra shapes used only by bursts. */
export const BURST_GLYPHS: Record<string, Glyph> = {
  ring: { d: 'M12 3a9 9 0 1 0 .01 0zM12 8a4 4 0 1 1-.01 0z' },
  confetti: { d: 'M5 9h14v6H5z' },
  drop: { d: 'M12 2.5C16 8 19 11 19 15a7 7 0 0 1-14 0c0-4 3-7 7-12.5z' },
  bolt: { d: 'M14 1.5L4.5 13.5h6L8.5 22.5 19.5 9.5h-6.5z' },
};

export const ALL_GLYPHS: Record<string, Glyph> = { ...GLYPHS, ...BURST_GLYPHS };
