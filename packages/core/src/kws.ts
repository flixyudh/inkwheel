import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './env.js';
import { log } from './log.js';

/**
 * Kids Web Services, Parent Verification Service (Epic developer docs, read 2026-12-22):
 * - token: client_credentials at KWS_AUTH_URL with Basic clientId:apiKey, scope "verification";
 * - POST {KWS_API_URL}/v1/verifications/send-email {email, location, language, userContext:"parent", externalPayload};
 * - webhook "parent-verified" signed in x-kws-signature: t=<ts>,v1=<hex hmac-sha256(secret, `${t}.${rawBody}`)>.
 * With KWS_MOCK=true nothing leaves the server: the request is logged and the dev route
 * /v1/dev/kws/verify can complete it, so the whole consent flow runs without a KWS account.
 */

let token: { value: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  if (token && token.expiresAt > Date.now() + 30_000) return token.value;
  const basic = Buffer.from(`${env.kws.clientId}:${env.kws.clientSecret}`).toString('base64');
  const res = await fetch(env.kws.authUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}`, 'User-Agent': 'inkwheel-api/1.0' },
    body: 'grant_type=client_credentials&scope=verification',
  });
  if (!res.ok) throw new Error(`KWS token request failed: ${res.status}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
  return token.value;
}

export function kwsConfigured(): boolean {
  return env.kws.mock || !!(env.kws.apiUrl && env.kws.clientId && env.kws.clientSecret && env.kws.webhookSecret);
}

export interface ParentVerificationRequest {
  parentEmail: string;
  country: string;
  language: string;
  /** Our consent reference; comes back in the webhook. Max 250 characters. */
  externalPayload: string;
}

export async function sendParentVerification(r: ParentVerificationRequest): Promise<{ mocked: boolean }> {
  if (env.kws.mock) {
    log.info({ ref: r.externalPayload, country: r.country }, 'KWS mock: parent verification email not sent');
    return { mocked: true };
  }
  if (!kwsConfigured()) throw new Error('KWS is not configured (KWS_API_URL, KWS_CLIENT_ID, KWS_CLIENT_SECRET, KWS_WEBHOOK_SECRET)');
  const send = async (tok: string) =>
    fetch(`${env.kws.apiUrl.replace(/\/$/, '')}/v1/verifications/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, 'User-Agent': 'inkwheel-api/1.0' },
      body: JSON.stringify({ email: r.parentEmail, location: r.country, language: r.language, userContext: 'parent', externalPayload: r.externalPayload.slice(0, 250) }),
    });
  let res = await send(await accessToken());
  if (res.status === 401) {
    token = null;
    res = await send(await accessToken());
  }
  if (res.status === 429) throw new Error('KWS rate limit: 10 requests per hour per parent email');
  if (!res.ok) throw new Error(`KWS send-email failed: ${res.status}`);
  return { mocked: false };
}

/** Verifies x-kws-signature against the raw body; any v1 signature may match (secret rotation). */
export function verifyKwsSignature(header: string | undefined, rawBody: string, secrets = [env.kws.webhookSecret]): boolean {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.trim());
  const t = parts.find((p) => p.startsWith('t='))?.slice(2);
  const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!t || !sigs.length) return false;
  // Reject replays older than 10 minutes (t is in milliseconds in the docs' example).
  const ts = Number(t);
  if (Number.isFinite(ts) && Math.abs(Date.now() - (ts > 1e12 ? ts : ts * 1000)) > 10 * 60_000) return false;
  for (const secret of secrets.filter(Boolean)) {
    const mine = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
    for (const s of sigs) {
      if (s.length === mine.length && timingSafeEqual(Buffer.from(s), Buffer.from(mine))) return true;
    }
  }
  return false;
}

export interface KwsParentVerified {
  name: string;
  payload: { parentEmail?: string; externalPayload?: string; status?: { verified?: boolean; transactionId?: string } };
}
