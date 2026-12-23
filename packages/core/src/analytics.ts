import { getDb, sql } from '@inkwheel/db';
import { log } from './log.js';

export interface AnalyticsEvent {
  playerId: string | null;
  name: string;
  props?: Record<string, unknown>;
  configVersion?: number | null;
  variants?: Record<string, string> | null;
  clientTs?: Date | null;
}

/** Event names the server accepts from clients (Backend spec, Analytics). Unknown names are dropped. */
export const CLIENT_EVENTS = new Set([
  'session_start', 'session_end', 'tutorial_step', 'screen_view', 'race_start', 'race_finish', 'wheel_drawn', 'wheel_rejected',
  'shop_view', 'offer_view', 'offer_click', 'ad_offer', 'ad_start', 'ad_complete', 'ad_fail', 'popup_shown', 'popup_action',
  'error_shown', 'reconnect', 'fps_sample', 'load_time', 'settings_change', 'share_click', 'invite_sent', 'store_click',
]);

/** Keys that must never be stored in analytics, whatever the client sends. */
const BLOCKED_PROP_KEYS = /email|name|ip|address|phone|birth|message|body|text/i;

function cleanProps(p: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!p) return out;
  for (const [k, v] of Object.entries(p).slice(0, 30)) {
    if (BLOCKED_PROP_KEYS.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 120);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v;
  }
  return out;
}

const ensured = new Set<string>();
async function ensurePartition(d: Date): Promise<void> {
  const key = d.toISOString().slice(0, 7);
  if (ensured.has(key)) return;
  await sql`select ensure_analytics_partition(${key + '-01'}::date)`.execute(getDb());
  ensured.add(key);
}

/**
 * Stores events. Callers pass the player's analytics choice: opted-out players and players in
 * limited mode send nothing but operational events (server side, not profiled).
 */
export async function track(events: AnalyticsEvent[]): Promise<void> {
  if (!events.length) return;
  try {
    await ensurePartition(new Date());
    await getDb()
      .insertInto('analytics_events')
      .values(
        events.map((e) => ({
          player_id: e.playerId,
          name: e.name.slice(0, 60),
          props: JSON.stringify(cleanProps(e.props)),
          config_version: e.configVersion ?? null,
          variants: e.variants ? JSON.stringify(e.variants) : null,
          client_ts: e.clientTs ?? null,
        })),
      )
      .execute();
  } catch (err) {
    log.warn({ err }, 'analytics insert failed');
  }
}

export function trackOne(e: AnalyticsEvent): void {
  void track([e]);
}
