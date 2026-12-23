import { capabilities, env, loadGateInput, localDate, log, type PushJob, activeConfig } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import webpush from 'web-push';

const TEXT: Record<string, Record<'en' | 'id', string>> = {
  'push.room_invite.title': { en: '{name} invited you to race', id: '{name} mengajakmu balapan' },
  'push.room_invite.body': { en: 'Tap to join the room.', id: 'Ketuk untuk masuk ruangan.' },
  'push.clan_night.title': { en: 'Clan race night is starting', id: 'Malam balap klan dimulai' },
  'push.clan_night.body': { en: 'Your clanmates are waiting.', id: 'Teman klanmu sedang menunggu.' },
  'push.missions.title': { en: 'New daily missions', id: 'Misi harian baru' },
  'push.missions.body': { en: 'Three fresh missions are ready.', id: 'Tiga misi baru sudah siap.' },
  'push.season_end.title': { en: 'Season ends in 24 hours', id: 'Musim berakhir dalam 24 jam' },
  'push.season_end.body': { en: 'Claim your pass rewards before it ends.', id: 'Klaim hadiah pass sebelum berakhir.' },
  'push.rewards.title': { en: 'Rewards are waiting', id: 'Hadiah menunggumu' },
  'push.rewards.body': { en: 'Open your inbox to claim them.', id: 'Buka kotak masuk untuk mengklaim.' },
};

function fill(s: string, p: Record<string, string | number> = {}): string {
  return s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p[k] ?? ''));
}

let ready = false;
function init(): boolean {
  if (ready) return true;
  if (!env.push.vapidPublic || !env.push.vapidPrivate) return false;
  webpush.setVapidDetails(env.push.subject, env.push.vapidPublic, env.push.vapidPrivate);
  ready = true;
  return true;
}

/** Sends one push to every device of a player, within the daily cap and outside quiet hours. */
export async function sendPush(job: PushJob): Promise<'sent' | 'skipped' | 'disabled'> {
  if (!init()) return 'disabled';
  const db = getDb();
  const p = await db
    .selectFrom('players')
    .innerJoin('player_settings', 'player_settings.player_id', 'players.id')
    .select(['players.time_zone', 'players.language', 'players.age_band', 'player_settings.push_kinds', 'player_settings.quiet_start', 'player_settings.quiet_end'])
    .where('players.id', '=', job.playerId)
    .where('players.status', '=', 'active')
    .executeTakeFirst();
  if (!p) return 'skipped';
  const { config } = await activeConfig();
  const caps = capabilities(await loadGateInput(job.playerId), config);
  if (!caps.push) return 'skipped';
  if (!((p.push_kinds as string[]) ?? []).includes(job.kind)) return 'skipped';
  // Quiet hours in the player's time zone: dropped, not delayed.
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: p.time_zone as string }).format(new Date()));
  const qs = Number(p.quiet_start);
  const qe = Number(p.quiet_end);
  const quiet = qs > qe ? hour >= qs || hour < qe : hour >= qs && hour < qe;
  if (quiet) return 'skipped';
  const day = localDate(p.time_zone as string);
  const used = await sql<{ count: number }>`insert into push_log (player_id, day, count) values (${job.playerId}, ${day}, 1)
    on conflict (player_id, day) do update set count = push_log.count + 1 returning count`.execute(db);
  if ((used.rows[0]?.count ?? 0) > config.notifications.pushDailyCap) return 'skipped';
  const lang = p.language === 'id' ? 'id' : 'en';
  const payload = JSON.stringify({
    title: fill(TEXT[job.titleKey]?.[lang] ?? job.titleKey, job.params),
    body: fill(TEXT[job.bodyKey]?.[lang] ?? job.bodyKey, job.params),
    url: job.url ?? '/',
    tag: job.kind,
  });
  const subs = await db.selectFrom('push_subscriptions').selectAll().where('player_id', '=', job.playerId).execute();
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint as string, keys: { p256dh: s.p256dh as string, auth: s.auth as string } }, payload, { TTL: 3600 });
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.deleteFrom('push_subscriptions').where('id', '=', s.id).execute();
      else log.warn({ err: (err as Error).message }, 'push failed');
    }
  }
  return 'sent';
}
