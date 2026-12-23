#!/usr/bin/env node
// Copies the CC0 models named in src/game/modelManifest.json into public/models/<pack>/<name>.glb.
//   node apps/client/scripts/import-models.mjs <folder holding one unzipped folder per pack>
// Pack folders are named as in the manifest ("nature-kit", "cube-pets" ...). Packs that ship separate
// .gltf + .bin + texture files (Racing Kit) are packed into one .glb. Only referenced models are copied.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] ? resolve(process.argv[2]) : null;
if (!src) {
  console.error('usage: import-models.mjs <packs folder>');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(here, '../src/game/modelManifest.json'), 'utf8'));
const out = join(here, '../public/models');

const refs = new Set();
const walk = (v) => {
  if (!v || typeof v !== 'object') return;
  if (typeof v.m === 'string') refs.add(v.m);
  if (Array.isArray(v.m)) v.m.forEach((m) => refs.add(m));
  for (const k of Object.keys(v)) if (k !== 'm') walk(v[k]);
};
walk(manifest);

const SKIP = /(Isometric|Side|Topdown|Unity package|Previews?|Textures)/;
function find(dir, file, depth = 0) {
  if (depth > 5) return null;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP.test(e.name)) continue;
      const r = find(p, file, depth + 1);
      if (r) return r;
    } else if (e.name === `${file}.glb`) return p;
  }
  for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile() && e.name === `${file}.gltf`) return join(dir, e.name);
  return null;
}

/** Packs a .gltf with external buffers and images into one binary glTF. */
function packGltf(path) {
  const json = JSON.parse(readFileSync(path, 'utf8'));
  const dir = dirname(path);
  const chunks = [];
  let offset = 0;
  const add = (buf) => {
    const pad = (4 - (buf.length % 4)) % 4;
    chunks.push(buf, Buffer.alloc(pad));
    const at = offset;
    offset += buf.length + pad;
    return at;
  };
  const views = json.bufferViews ?? [];
  const bufStart = (json.buffers ?? []).map((b) => add(readFileSync(join(dir, decodeURI(b.uri)))));
  for (const v of views) v.byteOffset = (v.byteOffset ?? 0) + bufStart[v.buffer];
  for (const v of views) v.buffer = 0;
  for (const img of json.images ?? []) {
    if (!img.uri) continue;
    const data = readFileSync(join(dir, decodeURI(img.uri)));
    views.push({ buffer: 0, byteOffset: add(data), byteLength: data.length });
    img.bufferView = views.length - 1;
    img.mimeType = extname(img.uri).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
    delete img.uri;
  }
  json.bufferViews = views;
  json.buffers = [{ byteLength: offset }];
  const bin = Buffer.concat(chunks);
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (len, type) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.write(type, 4, 'latin1');
    return b;
  };
  return Buffer.concat([head, ch(js.length, 'JSON'), js, ch(bin.length, 'BIN\0'), bin]);
}

let copied = 0;
const missing = [];
for (const ref of [...refs].sort()) {
  const [pack, name] = ref.split('/');
  const root = join(src, pack);
  const file = existsSync(root) ? find(root, name) : null;
  if (!file) {
    missing.push(ref);
    continue;
  }
  const to = join(out, pack, `${name}.glb`);
  mkdirSync(dirname(to), { recursive: true });
  if (extname(file) === '.glb') {
    const buf = readFileSync(file);
    writeFileSync(to, buf);
    // Kenney's .glb files point at a shared Textures/colormap.png by relative path: copy it next to them.
    const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
    for (const img of json.images ?? []) {
      if (!img.uri || img.uri.startsWith('data:')) continue;
      const rel = decodeURI(img.uri);
      const dest = join(out, pack, rel);
      if (!existsSync(dest)) {
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(join(dirname(file), rel), dest);
      }
    }
  } else writeFileSync(to, packGltf(file));
  copied++;
}
console.log(`copied ${copied} of ${refs.size} models into ${out}`);
if (missing.length) {
  console.error('missing:', missing.join(', '));
  process.exitCode = 1;
}
void basename;
void statSync;
