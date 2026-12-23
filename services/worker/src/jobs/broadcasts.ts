import { activeConfig, capabilities, enqueue, loadGateInput, matchesAudience, type BroadcastAudience } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';

/**
 * Every minute: a broadcast that has started and was not yet sent goes out on its extra channels.
 * The inbox copy needs no sending (players read broadcasts live). Push goes to players who allow
 * reward pushes; email goes only to players who opted in to news and may receive marketing email.
 */
export async function sendBroadcasts(now = new Date()): Promise<{ sent: number; pushes: number; emails: number }> {
  const db = getDb();
  const due = await db
    .updateTable('inbox_broadcasts')
    .set({ sent_at: now })
    .where('sent_at', 'is', null)
    .where('starts_at', '<=', now)
    .where('expires_at', '>', now)
    .returningAll()
    .execute();
  let pushes = 0;
  let emails = 0;
  const { config } = await activeConfig();
  for (const b of due) {
    const channels = (b.channels as string[]) ?? ['inbox'];
    if (!channels.includes('push') && !channels.includes('email')) continue;
    const audience = (typeof b.audience === 'string' ? JSON.parse(b.audience) : b.audience) as BroadcastAudience;
    const title = (typeof b.title === 'string' ? JSON.parse(b.title) : b.title) as Record<string, string>;
    const body = (typeof b.body === 'string' ? JSON.parse(b.body) : b.body) as Record<string, string>;
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await db
        .selectFrom('players')
        .innerJoin('player_settings', 'player_settings.player_id', 'players.id')
        .leftJoin('user', 'user.id', 'players.auth_user_id')
        .select(['players.id', 'players.country', 'players.level', 'players.age_band', 'players.is_payer', 'players.created_at', 'players.language', 'player_settings.push_kinds', 'player_settings.email_optins', 'user.email', 'user.isAnonymous'])
        .where('players.status', '=', 'active')
        .where('players.id', '>', after)
        .orderBy('players.id')
        .limit(500)
        .execute();
      if (!rows.length) break;
      after = rows[rows.length - 1]!.id as string;
      for (const p of rows) {
        if (!matchesAudience(audience, { ...p, id: p.id as string })) continue;
        const lang = p.language === 'id' ? 'id' : 'en';
        if (channels.includes('push') && ((p.push_kinds as string[]) ?? []).includes('rewards')) {
          await enqueue('push', 'send', { playerId: p.id, kind: 'rewards', titleKey: title[lang] ?? title.en ?? '', bodyKey: body[lang] ?? body.en ?? '', url: '/inbox' }, { removeOnComplete: true, removeOnFail: true });
          pushes++;
        }
        if (channels.includes('email') && p.email && !p.isAnonymous && ((p.email_optins as string[]) ?? []).includes('marketing')) {
          const caps = capabilities(await loadGateInput(p.id as string), config);
          if (!caps.marketingEmail) continue;
          await enqueue('email', 'send', { to: p.email, template: 'marketing', language: lang, data: { subject: title[lang] ?? title.en, body: body[lang] ?? body.en, link: b.link ?? undefined }, playerId: p.id }, { removeOnComplete: true, removeOnFail: true });
          emails++;
        }
      }
    }
  }
  void sql;
  return { sent: due.length, pushes, emails };
}
