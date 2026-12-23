import { enqueue, env, log, sendInbox, token } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EXPORT_TTL_DAYS = 7;

/** Builds the player's data copy as one JSON file (Privacy spec, right of access and portability). */
export async function buildExport(playerId: string, exportId: string): Promise<string | null> {
  const db = getDb();
  const p = await db.selectFrom('players').selectAll().where('id', '=', playerId).executeTakeFirst();
  if (!p || p.status === 'deleted') return null;
  const by = (t: Parameters<typeof db.selectFrom>[0]) => db.selectFrom(t).selectAll().where('player_id' as never, '=', playerId as never).execute();
  const u = p.auth_user_id ? await db.selectFrom('user').select(['email', 'name', 'createdAt', 'isAnonymous']).where('id', '=', p.auth_user_id as string).executeTakeFirst() : null;
  const linked = p.auth_user_id ? await db.selectFrom('account').select(['providerId', 'createdAt']).where('userId', '=', p.auth_user_id as string).execute() : [];
  const data = {
    generatedAt: new Date().toISOString(),
    about: 'Your Inkwheel data. Operator: Yudi Iswandi, Indonesia. Questions: privacy@inkwheel.yudi.page',
    account: {
      id: p.id,
      displayName: p.display_name,
      friendCode: p.friend_code,
      country: p.country,
      language: p.language,
      timeZone: p.time_zone,
      birthYear: p.birth_year,
      birthMonth: p.birth_month,
      ageBand: p.age_band,
      consentStatus: p.consent_status,
      level: p.level,
      xp: p.xp,
      prestige: p.prestige,
      racesTotal: p.races_total,
      winsTotal: p.wins_total,
      createdAt: p.created_at,
      lastSeenAt: p.last_seen_at,
      email: u && !u.isAnonymous ? u.email : null,
      signInMethods: linked.map((a) => ({ provider: a.providerId, linkedAt: a.createdAt })),
    },
    nameHistory: await by('player_names'),
    settings: await by('player_settings'),
    wallet: await by('wallets'),
    inventory: await by('inventory'),
    loadout: await by('loadouts'),
    missions: await by('missions'),
    pass: await by('pass_progress'),
    ratings: await by('ratings'),
    leagues: await by('league_state'),
    tourStars: await by('tour_stars'),
    bestTimes: await by('best_times'),
    badges: await by('achievements'),
    races: await db
      .selectFrom('race_entries')
      .innerJoin('races', 'races.id', 'race_entries.race_id')
      .select(['races.id', 'races.mode', 'races.track_id', 'races.ended_at', 'race_entries.place', 'race_entries.finish_ms', 'race_entries.lp_delta'])
      .where('race_entries.player_id', '=', playerId)
      .orderBy('races.ended_at', 'desc')
      .limit(5000)
      .execute(),
    friends: [
      ...(await db.selectFrom('friendships').innerJoin('players', 'players.id', 'friendships.b').select(['players.display_name', 'friendships.since']).where('friendships.a', '=', playerId).execute()),
      ...(await db.selectFrom('friendships').innerJoin('players', 'players.id', 'friendships.a').select(['players.display_name', 'friendships.since']).where('friendships.b', '=', playerId).execute()),
    ],
    blocks: await db.selectFrom('blocks').innerJoin('players', 'players.id', 'blocks.blocked').select(['players.display_name', 'blocks.created_at']).where('blocks.blocker', '=', playerId).execute(),
    clan: await db.selectFrom('clan_members').innerJoin('clans', 'clans.id', 'clan_members.clan_id').select(['clans.name', 'clans.tag', 'clan_members.role', 'clan_members.joined_at']).where('clan_members.player_id', '=', playerId).execute(),
    chatMessages: await db.selectFrom('chat_messages').select(['channel', 'body', 'quick_id', 'created_at']).where('sender', '=', playerId).orderBy('created_at', 'desc').limit(20000).execute(),
    inbox: await by('inbox'),
    orders: await db.selectFrom('orders').select(['id', 'product_id', 'provider', 'amount_minor', 'currency', 'gems', 'status', 'created_at', 'granted_at']).where('player_id', '=', playerId).execute(),
    ledger: await db.selectFrom('ledger').select(['currency', 'delta', 'balance_after', 'reason', 'created_at']).where('player_id', '=', playerId).orderBy('id', 'desc').limit(20000).execute(),
    consent: await by('consent'),
    supportTickets: await by('support_tickets'),
    reportsYouMade: await db.selectFrom('reports').select(['target_type', 'reason', 'status', 'created_at']).where('reporter', '=', playerId).execute(),
    sanctions: await db.selectFrom('sanctions').select(['kind', 'reason', 'starts_at', 'ends_at', 'revoked_at']).where('player_id', '=', playerId).execute(),
    pushDevices: (await by('push_subscriptions')).length,
  };
  const dir = env.exportDir;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${exportId}.json`);
  writeFileSync(path, JSON.stringify(data, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2));
  const expires = new Date(Date.now() + EXPORT_TTL_DAYS * 86400000);
  await db.updateTable('data_exports').set({ status: 'ready', path, token: token(24), ready_at: new Date(), expires_at: expires }).where('id', '=', exportId).execute();
  await db.updateTable('privacy_requests').set({ completed_at: new Date() }).where('player_id', '=', playerId).where('kind', '=', 'access').where('completed_at', 'is', null).execute();
  await sendInbox({ playerId, type: 'announcement', titleKey: 'inbox.export_ready.title', bodyKey: 'inbox.export_ready.body', params: { exportId }, expiresAt: expires });
  if (u && !u.isAnonymous && !String(u.email).endsWith('@guest.inkwheel.invalid')) {
    await enqueue('email', 'send', { to: u.email, template: 'export_ready', language: p.language, data: { link: env.publicUrl }, playerId });
  }
  log.info({ exportId }, 'export ready');
  return path;
}

/** Daily: removes export files after 7 days. */
export async function expireExports(): Promise<{ removed: number }> {
  const db = getDb();
  const old = await db.selectFrom('data_exports').select(['id', 'path']).where('expires_at', '<', new Date()).where('status', '=', 'ready').execute();
  for (const e of old) {
    if (e.path) rmSync(String(e.path), { force: true });
    await db.updateTable('data_exports').set({ status: 'expired', path: null, token: null }).where('id', '=', e.id).execute();
  }
  return { removed: old.length };
}
