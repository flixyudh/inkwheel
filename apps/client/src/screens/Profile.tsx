import { TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import type { PublicProfile } from '@inkwheel/proto';
import { useTranslation } from 'react-i18next';
import { fmtNum, fmtRaceMs, itemName } from '../i18n/index.js';
import { post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { useGameConfig } from '../net/config.js';
import { dmChannel } from './Social.js';
import { Avatar, Bar, Button, Icon, ItemThumb, Screen, Skeleton } from '../ui/components.js';
import { openBlock, openChangeName, openReport } from '../modals/dialogs.js';

/** Profile (Stitch 12): yours, or another player's with friend, message, block and report. */
export default function Profile({ params }: { params: Record<string, string> }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const id = params.id ?? me.id;
  const own = id === me.id;
  const q = useApi<PublicProfile>(`/v1/players/${id}`);
  const p = q.data;
  const push = useNav((s) => s.push);
  const cfg = useGameConfig();
  if (!p) return <Screen title={t('nav.profile', 'Profile')}><Skeleton kind="card" n={3} /></Screen>;
  return (
    <Screen title={t('nav.profile', 'Profile')} right={own ? <Button size="s" icon="settings" aria-label={t('nav.settings', 'Settings')} onClick={() => push('/settings')} /> : undefined}>
      <div className="card pad col center">
        <Avatar name={p.displayName} size={72} />
        <span className="row"><span className="headline">{p.displayName}</span>{own && <Button size="s" variant="ghost" icon="edit" aria-label={t('name.title', 'Change name')} onClick={() => openChangeName(cfg?.economy.nameChangeGems ?? 500, me.nameChanges === 0)} />}</span>
        <span className="label muted">{t('common.lvl', { n: p.level, defaultValue: 'LVL {{n}}' })}{p.prestige ? ` · ★${p.prestige}` : ''}{p.clan ? ` · ${t('clan.title', 'Clan')}: ${p.clan.name}` : ''}{p.league ? ` · ${t(`league.${p.league.league}`, p.league.league)}` : ''}</span>
        {own && <Bar value={me.xpIntoLevel} max={me.xpForLevel} label="XP" />}
        {own && <span className="label muted">{t('profile.friendCode', 'Friend code')}: <b className="mono">{me.friendCode}</b></span>}
        <div className="row wrap center">
          {[p.loadout.rider, p.loadout.vehicle, p.loadout.ink, p.loadout.trail].filter(Boolean).map((i) => <ItemThumb key={i!} id={i!} size={48} />)}
        </div>
      </div>
      {!own && !p.blocked && (
        <div className="actions">
          {p.isFriend ? (
            p.canMessage && <Button icon="chat" onClick={() => push(`/chat/${encodeURIComponent(dmChannel(me.id, p.id))}`, { name: p.displayName })}>{t('social.message', 'Message')}</Button>
          ) : p.friendRequestPending === 'none' ? (
            <Button variant="primary" icon="person_add" onClick={async () => {
              await post('/v1/friends/requests', { playerId: p.id });
              useUi.getState().toast({ text: t('social.requestSent', 'Friend request sent'), kind: 'success' });
              refresh(`/v1/players/${p.id}`);
            }}>{t('social.add', 'Add friend')}</Button>
          ) : (
            <span className="chip">{p.friendRequestPending === 'sent' ? t('social.sent', 'Request sent') : t('social.received', 'They sent you a request')}</span>
          )}
          <Button icon="block" onClick={() => openBlock(p.id, p.displayName, () => refresh(`/v1/players/${p.id}`))}>{t('block.short', 'Block')}</Button>
          <Button icon="flag" onClick={() => openReport({ type: 'profile', id: p.id, name: p.displayName })}>{t('report.title', 'Report')}</Button>
        </div>
      )}
      {p.blocked && <div className="banner">{t('profile.blocked', 'You blocked this player.')}</div>}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <Stat label={t('profile.races', 'Races')} value={fmtNum(p.stats.races)} />
        <Stat label={t('profile.wins', '1st place wins')} value={fmtNum(p.stats.wins)} />
        <Stat label={t('profile.stars', 'World Tour stars')} value={`${p.stats.stars} / ${TRACK_INDEX.length * 3}`} />
        <Stat label={t('profile.best', 'Best time')} value={p.bestTimes[0] ? fmtRaceMs(p.bestTimes[0].ms) : '-'} />
      </div>
      <div className="card pad col">
        <span className="title">{t('profile.badges', 'World badges')}</span>
        <div className="row wrap">
          {WORLDS.map((w) => {
            const got = p.badges.includes(`world_${w.key}`);
            return (
              <span key={w.id} className="chip" style={{ opacity: got ? 1 : 0.35 }} title={itemName(w.name)}>
                <Icon name="military_tech" fill style={{ fontSize: 16, color: got ? w.accent : undefined }} /> {itemName(w.name)}
              </span>
            );
          })}
        </div>
      </div>
      {!!p.bestTimes.length && (
        <div className="list">
          {p.bestTimes.map((b) => (
            <div key={b.trackId} className="li">
              <span className="grow">{itemName(TRACK_INDEX.find((x) => x.id === b.trackId)?.name)}</span>
              <span className="mono">{fmtRaceMs(b.ms)}</span>
            </div>
          ))}
        </div>
      )}
      {own && <Button onClick={() => push('/leagues')} icon="emoji_events">{t('nav.leagues', 'Leagues')}</Button>}
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card flat pad col tight">
      <span className="label muted">{label}</span>
      <span className="headline mono">{value}</span>
    </div>
  );
}
