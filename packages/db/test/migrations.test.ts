import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

describe('migrations', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  it('are numbered in order with no gaps or repeats', () => {
    expect(files.length).toBeGreaterThan(0);
    files.forEach((f, i) => expect(f.slice(0, 3)).toBe(String(i).padStart(3, '0')));
  });
  it('each holds SQL', () => {
    for (const f of files) expect(readFileSync(DIR + f, 'utf8').trim().length).toBeGreaterThan(20);
  });
  it('seed the English banned words', () => {
    const seed = files.find((f) => f.includes('banned_words_en'));
    expect(seed).toBeDefined();
    expect(readFileSync(DIR + seed!, 'utf8')).toMatch(/insert into banned_words/i);
  });
});
