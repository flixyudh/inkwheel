import { ITEMS_BY_ID, STARTER_ITEMS } from '@inkwheel/catalog';
import { configForPlayer, levelFromXp, xpForLevel, type GameConfig } from '@inkwheel/config';
import { getDb, sql, type Tx } from '@inkwheel/db';
import { ApiError, type AgeBand, type ConsentStatus, type Loadout, type Me, type PlayerSettings } from '@inkwheel/proto';
import { CODE_ALPHABET } from './codes.js';
import { computeBadges } from './inbox.js';
import { generateName } from './names.js';
import { getWallet } from './economy.js';

export interface NewPlayer {
  authUserId: string | null;
  country: string;
  language: string;
  timeZone: string;
}

async function freeFriendCode(tx: Tx): Promise<string> {
  for (let i = 0; i < 30; i++) {
    let c = '';
    for (let j = 0; j < 8; j++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    const hit = await tx.selectFrom('players').select('id').where('friend_code', '=', c).executeTakeFirst();
    if (!hit) return c;
  }
  throw new ApiError(500, 'UNKNOWN', 'could not allocate a friend code');
}

/** Starter loadout: the first starter item of each slot, plus up to four starter emotes. */
export function starterLoadout(): Loadout {
  const pick = (slot: string) => STARTER_ITEMS.find((id) => ITEMS_BY_ID.get(id)?.slot === slot) ?? null;
  return {
    rider: pick('rider'),
    vehicle: pick('vehicle'),
    ink: pick('ink'),
    trail: pick('trail'),
    burst: pick('burst'),
    emotes: STARTER_ITEMS.filter((id) => ITEMS_BY_ID.get(id)?.slot === 'emote').slice(0, 4),
    pose: pick('pose'),
    frame: pick('frame'),
    banner: pick('banner'),
  };
}

/** Creates a guest or linked player with wallet, starter items, loadout and settings, in one transaction. */
export async function createPlayer(p: NewPlayer): Promise<string> {
  const name = await generateName();
  return getDb()
    .transaction()
    .execute(async (tx) => {
      const code = await freeFriendCode(tx);
      const row = await tx
        .insertInto('players')
        .values({
          auth_user_id: p.authUserId,
          display_name: name,
          name_lower: name.toLowerCase(),
          friend_code: code,
          country: p.country.toUpperCase().slice(0, 2),
          language: p.language,
          time_zone: p.timeZone,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const id = row.id as string;
      await tx.insertInto('wallets').values({ player_id: id }).execute();
      await tx.insertInto('player_settings').values({ player_id: id }).execute();
      if (STARTER_ITEMS.length) {
        await tx
          .insertInto('inventory')
          .values(STARTER_ITEMS.map((itemId) => ({ player_id: id, item_id: itemId, source: 'starter', is_new: false })))
          .execute();
      }
      const lo = starterLoadout();
      await tx.insertInto('loadouts').values({ player_id: id, ...lo, emotes: lo.emotes }).execute();
      return id;
    });
}

export async function playerByAuthUser(authUserId: string): Promise<string | null> {
  const row = await getDb().selectFrom('players').select('id').where('auth_user_id', '=', authUserId).where('status', '!=', 'deleted').executeTakeFirst();
  return (row?.id as string | undefined) ?? null;
}

export async function getLoadout(playerId: string): Promise<Loadout> {
  const r = await getDb().selectFrom('loadouts').selectAll().where('player_id', '=', playerId).executeTakeFirst();
  if (!r) return starterLoadout();
  return {
    rider: r.rider as string | null,
    vehicle: r.vehicle as string | null,
    ink: r.ink as string | null,
    trail: r.trail as string | null,
    burst: r.burst as string | null,
    emotes: (r.emotes as string[]) ?? [],
    pose: r.pose as string | null,
    frame: r.frame as string | null,
    banner: r.banner as string | null,
  };
}

export async function getSettings(playerId: string): Promise<PlayerSettings> {
  const s = await getDb().selectFrom('player_settings').selectAll().where('player_id', '=', playerId).executeTakeFirst();
  return {
    chatRegional: s?.chat_regional ?? true,
    chatGlobal: s?.chat_global ?? true,
    dmPolicy: (s?.dm_policy as 'friends' | 'nobody') ?? 'friends',
    pushKinds: (s?.push_kinds as string[]) ?? [],
    emailOptins: (s?.email_optins as string[]) ?? [],
    quietStart: Number(s?.quiet_start ?? 22),
    quietEnd: Number(s?.quiet_end ?? 8),
    adsPersonalised: !!s?.ads_personalised,
    analyticsOptOut: !!s?.analytics_opt_out,
    privacyChoiceAt: s?.privacy_choice_at ? new Date(s.privacy_choice_at as Date).toISOString() : null,
    client: (typeof s?.client === 'string' ? JSON.parse(s.client) : s?.client) ?? {},
  };
}

/** The full Me object the client keeps after boot (Client UI spec, Session). */
export async function buildMe(playerId: string, cfg: GameConfig): Promise<Me> {
  const db = getDb();
  const p = await db.selectFrom('players').selectAll().where('id', '=', playerId).executeTakeFirst();
  if (!p) throw new ApiError(404, 'NOT_FOUND', 'player not found');
  const [wallet, loadout, settings, badges, consent, clan, accounts, user] = await Promise.all([
    getWallet(playerId),
    getLoadout(playerId),
    getSettings(playerId),
    computeBadges(playerId),
    db.selectFrom('consent').select('permissions').where('player_id', '=', playerId).executeTakeFirst(),
    db
      .selectFrom('clan_members')
      .innerJoin('clans', 'clans.id', 'clan_members.clan_id')
      .select(['clans.id', 'clans.name', 'clans.tag', 'clan_members.role'])
      .where('clan_members.player_id', '=', playerId)
      .executeTakeFirst(),
    p.auth_user_id ? db.selectFrom('account').select('providerId').where('userId', '=', p.auth_user_id as string).execute() : Promise.resolve([]),
    p.auth_user_id ? db.selectFrom('user').select(['email', 'isAnonymous']).where('id', '=', p.auth_user_id as string).executeTakeFirst() : Promise.resolve(undefined),
  ]);
  const lv = levelFromXp(cfg, Number(p.xp));
  const providers = (accounts as { providerId: string }[]).map((a) => a.providerId).filter((x) => x !== 'anonymous');
  const isGuest = !user || !!(user as { isAnonymous?: boolean }).isAnonymous || providers.length === 0;
  const first = new Date(p.first_session_at as Date);
  const { variants } = configForPlayer(cfg, playerId, { level: lv.level, country: p.country as string, isNew: Date.now() - first.getTime() < 7 * 86400_000, now: new Date() });
  return {
    id: playerId,
    displayName: p.display_name as string,
    nameChanges: Number(p.name_changes),
    friendCode: p.friend_code as string,
    country: p.country as string,
    language: p.language as string,
    timeZone: p.time_zone as string,
    ageBand: p.age_band as AgeBand,
    consentStatus: p.consent_status as ConsentStatus,
    consentPermissions: ((typeof consent?.permissions === 'string' ? JSON.parse(consent.permissions) : consent?.permissions) ?? {}) as Record<string, boolean>,
    level: lv.level,
    xp: Number(p.xp),
    xpIntoLevel: lv.into,
    xpForLevel: xpForLevel(cfg, lv.level),
    prestige: lv.prestige,
    isGuest,
    linkedProviders: providers,
    email: isGuest ? null : ((user as { email?: string } | undefined)?.email ?? null),
    wallet,
    loadout,
    stats: { races: Number(p.races_total), wins: Number(p.wins_total), podiums: Number(p.podiums_total) },
    tutorialDone: !!p.tutorial_done,
    daysSinceFirstSession: Math.floor((Date.now() - first.getTime()) / 86400_000),
    sessions: Number(p.sessions_count),
    noAds: !!p.no_ads,
    isPayer: !!p.is_payer,
    createdAt: new Date(p.created_at as Date).toISOString(),
    status: p.status as string,
    deletionScheduledAt: p.deletion_scheduled_at ? new Date(p.deletion_scheduled_at as Date).toISOString() : null,
    settings,
    clan: clan ? { id: clan.id as string, name: clan.name as string, tag: clan.tag as string, role: clan.role as string } : null,
    badges,
    variants,
  };
}

export async function touchSession(playerId: string): Promise<void> {
  await sql`update players set sessions_count = sessions_count + 1, last_seen_at = now() where id = ${playerId}`.execute(getDb());
}

/** Logs a privacy request with its legal deadline (72 hours by default; 30 days for a scheduled deletion). */
export async function recordPrivacyRequest(playerId: string | null, kind: 'access' | 'correction' | 'withdraw' | 'restrict' | 'object' | 'deletion' | 'other', channel: 'self_serve' | 'email', dueHours = 72): Promise<void> {
  await getDb().insertInto('privacy_requests').values({ player_id: playerId, kind, channel, due_at: new Date(Date.now() + dueHours * 3600_000) }).execute();
}
