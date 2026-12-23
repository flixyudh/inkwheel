import { env } from './env.js';
import { log } from './log.js';

/**
 * Refuses to start a production service with settings that would make it unsafe, and warns about
 * features that will quietly not work. Development (NODE_ENV=development) skips the hard checks.
 */
export function checkProduction(service: string): void {
  const prod = env.nodeEnv === 'production';
  const problems: string[] = [];
  const warnings: string[] = [];
  const secret = process.env.AUTH_SECRET ?? '';
  if (prod && secret.length < 32) problems.push('AUTH_SECRET must be at least 32 characters (generate one with: openssl rand -hex 32)');
  if (prod && /^(change|test|secret|password)/i.test(secret)) problems.push('AUTH_SECRET still looks like a placeholder');
  if (prod && env.kws.mock) problems.push('KWS_MOCK=true would let anyone approve a parental-consent request; set KWS_MOCK=false');
  if (prod && !env.publicUrl.startsWith('https://')) problems.push(`PUBLIC_URL must be https in production (got ${env.publicUrl})`);
  if (prod && /^(127\.|10\.|0\.0\.0\.0)/.test(process.env.POSTGRES_HOST ?? '')) warnings.push('POSTGRES_HOST looks like a private address; make sure it is your database');
  if (prod && process.env.TRUST_PROXY !== 'false' && !process.env.PUBLIC_HOST) warnings.push('TRUST_PROXY is on but PUBLIC_HOST is empty');
  if (!env.email.sesKey && !env.email.smtpUrl) warnings.push('no SES_ACCESS_KEY_ID or SMTP_URL: sign-up verification, password-reset and receipt emails cannot be delivered (they are written to the outbox folder)');
  if (!env.saweria.streamKey) warnings.push('SAWERIA_STREAM_KEY is empty: gem donations cannot be verified');
  if (!env.google.id && !env.discord.id) warnings.push('no Google or Discord keys: those sign-in buttons stay hidden');
  for (const w of warnings) log.warn({ service }, `config: ${w}`);
  if (problems.length) {
    for (const p of problems) log.fatal({ service }, `unsafe configuration: ${p}`);
    throw new Error(`Unsafe production configuration: ${problems.join('; ')}`);
  }
}
