import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb, runMigrations, sql } from '@inkwheel/db';
import { activeConfig, closeQueues, closeValkey, createPlayer, env, playerHash, queue, reloadConfig, vk } from '@inkwheel/core';
import { loadTrack } from '@inkwheel/catalog/tracks-node';
import { RaceSim, encodeInputLog, initRapier } from '@inkwheel/sim';
import { renderEmail } from '../src/templates.js';
import { sendEmail } from '../src/email.js';
import { deletePlayer, runDueDeletions } from '../src/jobs/deletion.js';
import { buildExport } from '../src/jobs/exports.js';
import { rolloverSeasons, unclaimedPass } from '../src/jobs/seasons.js';
import { weeklyClanReset, clanLevel } from '../src/jobs/clans.js';
import { dailyRetention, analyticsPartitions } from '../src/jobs/housekeeping.js';
import { auditRace } from '../src/jobs/audit.js';
import { maintenanceTick } from '../src/jobs/events.js';
import { runJob } from '../src/runner.js';
import { startWorker, SCHEDULES } from '../src/main.js';

const db = () => getDb();

async function makeUser(email: string, anonymous = false): Promise<string> {
  const id = randomUUID();
  await db().insertInto('user').values({ id, name: 'x', email, emailVerified: true, isAnonymous: anonymous }).execute();
  return id;
}

async function makePlayer(email: string | null): Promise<string> {
  const uid = email ? await makeUser(email) : null;
  return createPlayer({ authUserId: uid, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
}

beforeAll(async () => {
  process.env.EMAIL_OUTBOX_DIR = '/tmp/iw-outbox';
  process.env.EXPORT_DIR = '/tmp/iw-exports';
  rmSync('/tmp/iw-outbox', { recursive: true, force: true });
  await runMigrations(process.env.DATABASE_URL, () => undefined);
  await vk().flushdb();
  await sql`truncate players, clans, "user", session, account, orders, ledger, reports, sanctions, seasons, races, maintenance, job_runs, ban_hashes, email_suppressions, config_versions cascade`.execute(getDb());
  await reloadConfig();
});

afterAll(async () => {
  await closeQueues();
  await closeValkey();
  await closeDb();
});

describe('email', () => {
  it('renders both languages, and marketing mail carries one-click unsubscribe', () => {
    const r = renderEmail('receipt', 'id', { orderId: 'IW-ABC123', amountIdr: 25000, gems: 175 }, 'p1');
    expect(r.subject).toContain('Permata');
    expect(r.text).toContain('25.000');
    expect(r.unsubscribeUrl).toBeNull();
    const m = renderEmail('marketing', 'en', { subject: 'New season', body: 'Hello <b>' }, 'p1');
    expect(m.unsubscribeUrl).toMatch(/\/v1\/email\/unsubscribe\?token=/);
    expect(m.html).not.toContain('<b>');
  });

  it('writes to the outbox folder when no provider is set, and respects suppressions', async () => {
    await sendEmail({ to: 'a@example.com', template: 'export_ready', language: 'en', data: {} });
    expect(readdirSync('/tmp/iw-outbox').length).toBe(1);
    await db().insertInto('email_suppressions').values({ email: 'b@example.com', reason: 'complaint' }).execute();
    await sendEmail({ to: 'b@example.com', template: 'marketing', language: 'en', data: { subject: 's', body: 'b' }, playerId: 'p' });
    expect(readdirSync('/tmp/iw-outbox').length).toBe(1);
  });
});

describe('account deletion', () => {
  it('erases a due player, keeps payments under a hash, and runs only once', async () => {
    const pid = await makePlayer('del@example.com');
    const other = await makePlayer(null);
    await db().insertInto('chat_messages').values({ channel: 'global', sender: pid, body: 'hi', kind: 'text' }).execute();
    await db().insertInto('chat_messages').values({ channel: 'global', sender: pid, body: 'held', kind: 'text', held_by_report: true }).execute();
    await db().insertInto('friendships').values({ a: pid < other ? pid : other, b: pid < other ? other : pid }).execute();
    await db().insertInto('orders').values({ player_id: pid, product_id: 'donation', provider: 'saweria', provider_ref: 'x1', amount_minor: 25000, currency: 'IDR', gems: 175, status: 'granted', donor_name: 'Budi' }).execute();
    await db().insertInto('ledger').values({ player_id: pid, currency: 'gems', delta: 175, balance_after: 175, reason: 'donation' }).execute();
    // Not due yet: skipped.
    await db().updateTable('players').set({ status: 'deletion_pending', deletion_scheduled_at: new Date(Date.now() + 86400000) }).where('id', '=', pid).execute();
    expect(await deletePlayer(pid)).toBe('skipped');
    await db().updateTable('players').set({ deletion_scheduled_at: new Date(Date.now() - 1000) }).where('id', '=', pid).execute();
    const before = await queue('email').count();
    expect((await runDueDeletions()).deleted).toBe(1);
    const p = await db().selectFrom('players').selectAll().where('id', '=', pid).executeTakeFirstOrThrow();
    expect(p.status).toBe('deleted');
    expect(p.auth_user_id).toBeNull();
    expect(p.display_name).toBe('Deleted player');
    expect(await db().selectFrom('user').select('id').where('email', '=', 'del@example.com').executeTakeFirst()).toBeUndefined();
    expect(await db().selectFrom('wallets').select('player_id').where('player_id', '=', pid).executeTakeFirst()).toBeUndefined();
    expect(await db().selectFrom('friendships').select('a').where((eb) => eb.or([eb('a', '=', pid), eb('b', '=', pid)])).executeTakeFirst()).toBeUndefined();
    const msgs = await db().selectFrom('chat_messages').select('body').where('sender', '=', pid).execute();
    expect(msgs.map((m) => m.body)).toEqual(['held']);
    const o = await db().selectFrom('orders').selectAll().where('provider_ref', '=', 'x1').executeTakeFirstOrThrow();
    expect(o.player_id).toBeNull();
    expect(o.player_hash).toBe(playerHash(pid, env.playerHashSecret));
    expect(o.donor_name).toBeNull();
    const l = await db().selectFrom('ledger').selectAll().where('player_hash', '=', o.player_hash as string).executeTakeFirstOrThrow();
    expect(l.player_id).toBeNull();
    expect(await queue('email').count()).toBe(before + 1);
    expect(await deletePlayer(pid, { force: true })).toBe('skipped');
  });

  it('keeps hashes of a permanently banned account to stop ban evasion', async () => {
    const pid = await makePlayer('banned@example.com');
    await db().insertInto('sanctions').values({ player_id: pid, kind: 'perm_ban', reason: 'cheating', issued_by: randomUUID() }).execute();
    expect(await deletePlayer(pid, { force: true })).toBe('deleted');
    expect(Number((await db().selectFrom('ban_hashes').select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow()).n)).toBe(1);
  });
});

describe('data export', () => {
  it('writes the player data file and marks it ready for 7 days', async () => {
    const pid = await makePlayer('exp@example.com');
    const ex = await db().insertInto('data_exports').values({ player_id: pid }).returning('id').executeTakeFirstOrThrow();
    const path = await buildExport(pid, ex.id as string);
    expect(path && existsSync(path)).toBe(true);
    const data = JSON.parse(readFileSync(path!, 'utf8'));
    expect(data.account.email).toBe('exp@example.com');
    expect(data.inventory.length).toBeGreaterThan(0);
    const row = await db().selectFrom('data_exports').selectAll().where('id', '=', ex.id).executeTakeFirstOrThrow();
    expect(row.status).toBe('ready');
    expect(new Date(row.expires_at as Date).getTime()).toBeGreaterThan(Date.now() + 6 * 86400000);
  });
});

describe('season rollover', () => {
  it('pays league rewards by peak, resets leagues, sends unclaimed pass rewards, and is safe to re-run', async () => {
    const { config: cfg } = await activeConfig();
    const pid = await makePlayer(null);
    const pass = [
      { tier: 1, free: { coins: 300 }, gold: { gems: 50 } },
      { tier: 2, free: null, gold: { coins: 500 } },
      { tier: 3, free: { gems: 30 }, gold: null },
    ];
    const s = await db()
      .insertInto('seasons')
      .values({ number: 1, theme: 't', starts_at: new Date(Date.now() - 70 * 86400000), ends_at: new Date(Date.now() - 6 * 60000), pass: JSON.stringify(pass), ranked_pool: [], status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db().insertInto('league_state').values({ player_id: pid, season_id: s.id, league: 'silver', division: 2, lp: 40, peak: 'gold', peak_division: 3, races: 12 }).execute();
    await db().insertInto('pass_progress').values({ player_id: pid, season_id: s.id, pass_xp: 2 * cfg.pass.xpPerTier + 10, gold: true, claimed_free: [1] }).execute();
    expect((await rolloverSeasons()).closed).toEqual([1]);
    const inbox = await db().selectFrom('inbox').selectAll().where('player_id', '=', pid).orderBy('created_at').execute();
    const league = inbox.find((i) => i.title_key === 'inbox.season_league.title')!;
    const rw = typeof league.rewards === 'string' ? JSON.parse(league.rewards) : league.rewards;
    expect(rw.gems).toBe(cfg.leagues.seasonRewardGems.gold);
    expect(rw.items).toHaveLength(1);
    const passMail = inbox.find((i) => i.title_key === 'inbox.season_pass.title')!;
    expect(typeof passMail.rewards === 'string' ? JSON.parse(passMail.rewards) : passMail.rewards).toEqual({ gems: 50, coins: 500 });
    const next = await db().selectFrom('seasons').selectAll().where('number', '=', 2).executeTakeFirstOrThrow();
    const ls = await db().selectFrom('league_state').selectAll().where('player_id', '=', pid).where('season_id', '=', next.id).executeTakeFirstOrThrow();
    expect([ls.league, ls.division]).toEqual(['bronze', 1]);
    expect(await vk().exists('ranked:frozen')).toBe(1);
    // Re-run: nothing more.
    await db().updateTable('seasons').set({ status: 'active' }).where('id', '=', s.id).execute();
    await rolloverSeasons();
    expect((await db().selectFrom('inbox').select('id').where('player_id', '=', pid).execute()).length).toBe(inbox.length);
  });

  it('only counts pass tiers the player reached', async () => {
    const { config: cfg } = await activeConfig();
    const tiers = [{ tier: 1, free: { coins: 1 }, gold: { coins: 2 } }, { tier: 2, free: { coins: 4 }, gold: null }];
    expect(unclaimedPass(tiers, 0, true, [], [], cfg)).toBeNull();
    expect(unclaimedPass(tiers, cfg.pass.xpPerTier, false, [], [], cfg)).toEqual({ coins: 1 });
  });
});

describe('clans', () => {
  it('pays reached goal tiers, groups clans and resets weekly points once a week', async () => {
    const a = await makePlayer(null);
    const b = await makePlayer(null);
    const clan = await db()
      .insertInto('clans')
      .values({ name: 'Ink Crew', name_lower: 'ink crew', tag: 'INK', emblem: JSON.stringify({}), join_rule: 'open', weekly_points: 3000, points: 6000 })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db().insertInto('clan_members').values([{ clan_id: clan.id, player_id: a, role: 'leader', weekly_points: 2000 }, { clan_id: clan.id, player_id: b, role: 'member', weekly_points: 1000 }]).execute();
    const r = await weeklyClanReset();
    expect(r.paid).toBe(2);
    const mail = await db().selectFrom('inbox').selectAll().where('player_id', '=', a).where('title_key', '=', 'inbox.clan_goal.title').executeTakeFirstOrThrow();
    expect((typeof mail.rewards === 'string' ? JSON.parse(mail.rewards) : mail.rewards).coins).toBe(900);
    const c = await db().selectFrom('clans').selectAll().where('id', '=', clan.id).executeTakeFirstOrThrow();
    expect(Number(c.weekly_points)).toBe(0);
    expect(Number(c.league_group)).toBe(1);
    expect(Number(c.level)).toBe(clanLevel(6000));
    expect((await weeklyClanReset()).paid).toBe(0);
  });
});

describe('retention', () => {
  it('deletes old chat and requests but keeps held messages, and manages analytics partitions', async () => {
    const p = await makePlayer(null);
    const q = await makePlayer(null);
    await db().insertInto('chat_messages').values({ channel: 'region:ID', sender: p, body: 'old', kind: 'text', created_at: new Date(Date.now() - 91 * 86400000) }).execute();
    await db().insertInto('friend_requests').values({ from_id: p, to_id: q, created_at: new Date(Date.now() - 8 * 86400000) }).execute();
    const out = await dailyRetention();
    expect(out.chat).toBeGreaterThanOrEqual(1);
    expect(out.friendRequests).toBe(1);
    expect(await db().selectFrom('chat_messages').select('id').where('body', '=', 'old').executeTakeFirst()).toBeUndefined();
    const parts = await analyticsPartitions();
    expect(parts.dropped).toEqual([]);
  });
});

describe('replay audit', () => {
  it('confirms an honest race and flags a tampered one', async () => {
    await initRapier();
    const track = loadTrack('w01t1');
    const seats = [{ playerId: null, botTier: 'pro' as const }, { playerId: null, botTier: 'casual' as const }];
    const race = new RaceSim({ track, seats, seed: 7, maxTicks: 60 * 150, wrapUpTicks: 60 * 5 });
    while (!race.ended) race.step();
    const res = race.results();
    const logs = race.inputLogs();
    race.dispose();
    const insertRace = async (tamper: boolean) => {
      const id = randomUUID();
      await db().insertInto('races').values({ id, mode: 'quick', track_id: 'w01t1', seed: 7, config_version: 1, wrap_up_ticks: 60 * 5, max_ticks: 60 * 150, started_at: new Date(), ended_at: new Date() }).execute();
      for (const r of res) {
        await db().insertInto('race_entries').values({ race_id: id, slot: r.seat, bot_tier: seats[r.seat]!.botTier, place: r.place, finish_ms: tamper && r.finishMs !== null && r.place === 1 ? r.finishMs - 5000 : r.finishMs, distance: r.distance }).execute();
        await db().insertInto('race_inputs').values({ race_id: id, slot: r.seat, inputs: Buffer.from(encodeInputLog(logs[r.seat] ?? [])) }).execute();
      }
      return id;
    };
    expect(await auditRace(await insertRace(false))).toBe('ok');
    expect(await auditRace(await insertRace(true))).toBe('mismatch');
  }, 60_000);
});

describe('maintenance and scheduling', () => {
  it('moves maintenance windows through their states', async () => {
    await db().insertInto('maintenance').values({ starts_at: new Date(Date.now() - 1000), ends_at: new Date(Date.now() + 3600000), message: JSON.stringify({ en: 'Upgrade', id: 'Peningkatan' }) }).execute();
    expect((await maintenanceTick()).started).toBe(1);
    await db().updateTable('maintenance').set({ ends_at: new Date(Date.now() - 1000) }).execute();
    expect((await maintenanceTick()).ended).toBe(1);
  });

  it('records job runs and never runs the same job twice at once', async () => {
    let calls = 0;
    const slow = () => new Promise<number>((r) => setTimeout(() => r(++calls), 200));
    const [x, y] = await Promise.all([runJob('t-lock', slow), runJob('t-lock', slow)]);
    expect([x, y].filter((v) => v === null)).toHaveLength(1);
    const row = await db().selectFrom('job_runs').selectAll().where('name', '=', 't-lock').executeTakeFirstOrThrow();
    expect(row.last_ok).toBeTruthy();
  });

  it('registers every scheduled job', async () => {
    const h = await startWorker();
    const schedulers = await queue('housekeeping').getJobSchedulers();
    expect(schedulers.map((s) => s.key ?? s.id).sort()).toEqual(SCHEDULES.map((s) => s.name).sort());
    await h.close();
  });
});
