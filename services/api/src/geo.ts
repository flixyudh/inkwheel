import { existsSync } from 'node:fs';
import { env, log } from '@inkwheel/core';
import type { FastifyRequest } from 'fastify';
import maxmind, { type CountryResponse, type Reader } from 'maxmind';

let reader: Reader<CountryResponse> | null = null;
let tried = false;

async function geo(): Promise<Reader<CountryResponse> | null> {
  if (tried) return reader;
  tried = true;
  const file = env.geoipDb;
  if (file && existsSync(file)) {
    try {
      reader = await maxmind.open<CountryResponse>(file);
    } catch (err) {
      log.warn({ err }, 'could not open GeoIP database');
    }
  }
  return reader;
}

/**
 * Country of a request: a trusted CDN header if configured (for example CF-IPCountry),
 * then a GeoLite2 Country database if one is mounted, then the default from .env.
 */
export async function countryOf(req: FastifyRequest): Promise<string | null> {
  const h = env.countryHeader;
  if (h) {
    const v = req.headers[h.toLowerCase()];
    const c = Array.isArray(v) ? v[0] : v;
    if (c && /^[A-Za-z]{2}$/.test(c) && c.toUpperCase() !== 'XX') return c.toUpperCase();
  }
  const r = await geo();
  if (r) {
    const hit = r.get(req.ip);
    const iso = hit?.country?.iso_code;
    if (iso) return iso.toUpperCase();
  }
  return env.defaultCountry || null;
}
