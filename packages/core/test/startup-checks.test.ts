import { afterEach, describe, expect, it } from 'vitest';
import { checkProduction } from '../src/startup-checks.js';

const keep = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
  Object.assign(process.env, keep);
});
const prod = (extra: Record<string, string>) => Object.assign(process.env, { NODE_ENV: 'production', PUBLIC_HOST: 'game.example.com', AUTH_SECRET: 'x'.repeat(40), KWS_MOCK: 'false', ...extra });

describe('production start-up checks', () => {
  it('accepts a sound production setup', () => {
    prod({});
    expect(() => checkProduction('api')).not.toThrow();
  });
  it('refuses a short or placeholder AUTH_SECRET', () => {
    prod({ AUTH_SECRET: 'short' });
    expect(() => checkProduction('api')).toThrow(/AUTH_SECRET/);
    prod({ AUTH_SECRET: 'change-me-change-me-change-me-change-me' });
    expect(() => checkProduction('api')).toThrow(/placeholder/);
  });
  it('refuses the parental-consent mock in production', () => {
    prod({ KWS_MOCK: 'true' });
    expect(() => checkProduction('api')).toThrow(/KWS_MOCK/);
  });
  it('refuses a plain-http public address in production', () => {
    prod({ PUBLIC_URL: 'http://game.example.com' });
    expect(() => checkProduction('api')).toThrow(/https/);
  });
  it('skips the hard checks outside production', () => {
    prod({ NODE_ENV: 'development', AUTH_SECRET: 'short', KWS_MOCK: 'true' });
    expect(() => checkProduction('api')).not.toThrow();
  });
});
