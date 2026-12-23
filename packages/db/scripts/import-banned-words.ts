/**
 * Imports a public word list (one word or phrase per line) into banned_words.
 * Usage: pnpm --filter @inkwheel/db import:banned-words -- <file> <lang: en|id|all>
 * Short words (5 letters or fewer after normalising) match whole words only.
 */
import { readFileSync } from 'node:fs';
import { closeDb, getDb } from '../src/index.js';

function norm(s: string): string {
  const map: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[013457@$]/g, (c) => map[c] ?? c)
    .replace(/[^a-z]/g, '')
    .replace(/(.)\1+/g, '$1');
}

const [file, lang] = process.argv.slice(2).filter((a) => a !== '--');
if (!file || !lang || !['en', 'id', 'all'].includes(lang)) {
  console.error('usage: import:banned-words <file> <en|id|all>');
  process.exit(1);
}
const seen = new Set<string>();
let added = 0;
for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
  const raw = line.split(/[,;\t]/)[0]?.trim() ?? '';
  if (!raw || raw.startsWith('#')) continue;
  const w = norm(raw);
  if (!w || seen.has(w)) continue;
  seen.add(w);
  const r = await getDb()
    .insertInto('banned_words')
    .values({ lang, word: w, match: w.length <= 5 || raw.includes(' ') ? 'whole' : 'contains' })
    .onConflict((oc) => oc.columns(['lang', 'word']).doNothing())
    .executeTakeFirst();
  added += Number(r.numInsertedOrUpdatedRows ?? 0);
}
console.log(`imported ${added} new words for ${lang} (${seen.size} in file)`);
await closeDb();
