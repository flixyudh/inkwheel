import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { CODE_ALPHABET, randomCode } from '../src/codes.js';
import { findOrderCode, newOrderCode, verifySaweriaSignature } from '../src/donations.js';
import { env } from '../src/env.js';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('donation order codes', () => {
  it('finds the code in a donor message however it is typed', () => {
    const code = newOrderCode();
    expect(code).toMatch(/^IW-[A-Z2-9]{6}$/);
    expect(findOrderCode(`semangat! ${code} gas`)).toBe(code);
    expect(findOrderCode(code.toLowerCase())).toBe(code);
    expect(findOrderCode(code.replace('-', ' '))).toBe(code);
    expect(findOrderCode('no code here')).toBeNull();
    expect(findOrderCode(null)).toBeNull();
  });
  it('random codes use only the unambiguous alphabet', () => {
    for (const ch of randomCode(200)) expect(CODE_ALPHABET).toContain(ch);
  });
});

describe('Saweria signature', () => {
  const body = { version: '2022.01', id: 'abc', amount_raw: 10000, donator_name: 'Ani', donator_email: 'a@example.com' };
  const sign = (key: string) => createHmac('sha256', key).update('2022.01abc10000Ania@example.com').digest('hex');
  it('accepts a correct signature and refuses a wrong or missing one', () => {
    expect(verifySaweriaSignature(sign('k1'), body, 'k1')).toBe(true);
    expect(verifySaweriaSignature(sign('k2'), body, 'k1')).toBe(false);
    expect(verifySaweriaSignature(undefined, body, 'k1')).toBe(false);
    expect(verifySaweriaSignature(sign('k1'), body, '')).toBe(false);
  });
});

describe('env', () => {
  it('each service reads its own port variable from the shared .env', () => {
    process.env.API_PORT = '8080';
    process.env.GAME_PORT = '2567';
    process.env.SERVICE_NAME = 'api';
    expect(env.port).toBe(8080);
    process.env.SERVICE_NAME = 'game';
    expect(env.port).toBe(2567);
  });
  it('builds the database, Valkey and site addresses from single values', () => {
    for (const k of ['DATABASE_URL', 'VALKEY_URL', 'PUBLIC_URL']) delete process.env[k];
    Object.assign(process.env, { POSTGRES_HOST: 'postgres', POSTGRES_USER: 'inkwheel', POSTGRES_PASSWORD: 'p@ss/word', POSTGRES_DB: 'inkwheel' });
    Object.assign(process.env, { VALKEY_HOST: 'valkey', VALKEY_PASSWORD: 'v#1', PUBLIC_HOST: 'inkwheel.yudi.page' });
    expect(env.databaseUrl).toBe('postgres://inkwheel:p%40ss%2Fword@postgres:5432/inkwheel');
    expect(env.valkeyUrl).toBe('redis://:v%231@valkey:6379');
    expect(env.publicUrl).toBe('https://inkwheel.yudi.page');
    process.env.PUBLIC_URL = 'http://localhost:5173';
    expect(env.publicUrl).toBe('http://localhost:5173');
  });
  it('fails fast when a required value is missing', () => {
    for (const k of ['DATABASE_URL', 'POSTGRES_PASSWORD']) delete process.env[k];
    expect(() => env.databaseUrl).toThrow(/POSTGRES_PASSWORD/);
  });
});
