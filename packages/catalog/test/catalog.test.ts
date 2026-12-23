import { describe, expect, it } from 'vitest';
import { BOT_NAMES, ITEMS, ITEMS_BY_ID, MISSION_TEMPLATES, QUICK_CHAT, STARTER_ITEMS, TRACK_INDEX, WORLDS } from '../src/index.js';
import { loadTrack } from '../src/tracks-node.js';

describe('catalog', () => {
  it('has 12 worlds with 5 tracks each, and every track file loads', () => {
    expect(WORLDS).toHaveLength(12);
    expect(TRACK_INDEX).toHaveLength(60);
    for (const e of TRACK_INDEX) {
      const t = loadTrack(e.id);
      expect(t.id).toBe(e.id);
      expect(t.worldId).toBe(e.worldId);
      expect(t.finishX).toBeGreaterThan(t.start.x);
    }
  });
  it('item ids are unique and each item has both names and a way to get it', () => {
    expect(ITEMS_BY_ID.size).toBe(ITEMS.length);
    for (const i of ITEMS) {
      expect(i.name.en.length).toBeGreaterThan(0);
      expect(i.name.id.length).toBeGreaterThan(0);
      expect(i.sources.length).toBeGreaterThan(0);
    }
    expect(STARTER_ITEMS.length).toBeGreaterThan(0);
  });
  it('quick-chat lines, missions and bot names are filled in', () => {
    expect(new Set(QUICK_CHAT.map((q) => q.id)).size).toBe(QUICK_CHAT.length);
    for (const q of QUICK_CHAT) expect(q.en && q.id_).toBeTruthy();
    expect(MISSION_TEMPLATES.length).toBeGreaterThan(0);
    expect(new Set(BOT_NAMES).size).toBe(BOT_NAMES.length);
  });
});
