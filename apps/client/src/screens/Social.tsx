import type { ClanDto, FriendDto, FriendsResponse } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18next from '../i18n/index.js';
import { fmtNum } from '../i18n/index.js';
import { del, get, post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { game } from '../net/game.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { useChat } from '../stores/chat.js';
import { Avatar, Bar, Button, EmptyState, Field, Icon, Screen, Skeleton, Tabs } from '../ui/components.js';
import { openBlock, openRemoveFriend, openReport } from '../modals/dialogs.js';
import { startRoom } from './play.js';

export const dmChannel = (a: string, b: string) => (a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`);

const PRESENCE: Record<string, string> = { offline: 'Offline', menu: 'Online', queue: 'Looking for a race', race: 'Racing', room: 'In a room' };

/** Social (Stitch 11): friends, requests, your clan and chat channels. */
export default function Social() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'friends' | 'requests' | 'chat'>('friends');
  const me = useSession((s) => s.me)!;
  const push = useNav((s) => s.push);
  const q = useApi<FriendsResponse>('/v1/friends', { refetchInterval: 30_000 });
  const clan = useApi<ClanDto>(me.clan ? `/v1/clans/${me.clan.id}` : null);
  const unread = useChat((s) => s.unread);
  const d = q.data;
  return (
    <Screen title={t('nav.social', 'Friends & Clan')} right={<Button size="s" icon="person_add" onClick={() => openAddFriend(d?.friendCode ?? me.friendCode)}>{t('social.add', 'Add')}</Button>}>
      {me.clan && clan.data ? (
        <button className="card pad col" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => push('/clan')}>
          <span className="label muted">{t('clan.level', { n: clan.data.level, defaultValue: 'Clan level {{n}}' })}</span>
          <span className="row between"><span className="title">{clan.data.name} [{clan.data.tag}]</span><span className="chip">{clan.data.memberCount} / 30</span></span>
          <span className="label">{t('clan.weeklyGoal', 'Weekly clan goal')}</span>
          <Bar value={clan.data.weeklyPoints} max={clan.data.weeklyGoal.tiers.find((x) => x > clan.data!.weeklyPoints) ?? clan.data.weeklyGoal.tiers.at(-1) ?? 1} tone="accent" />
          <span className="label muted">{fmtNum(clan.data.weeklyPoints)} / {fmtNum(clan.data.weeklyGoal.tiers.find((x) => x > clan.data!.weeklyPoints) ?? clan.data.weeklyGoal.tiers.at(-1) ?? 0)}</span>
        </button>
      ) : (
        <button className="card pad row" onClick={() => push('/clan')} style={{ cursor: 'pointer' }}>
          <Icon name="shield" fill style={{ fontSize: 32, color: 'var(--c-primary)' }} />
          <span className="col tight grow" style={{ textAlign: 'left' }}>
            <span className="title">{t('clan.find', 'Find or make a clan')}</span>
            <span className="label muted">{me.level < 10 ? t('clan.level10', 'Clans open at level 10') : t('clan.why', 'Race together for weekly rewards')}</span>
          </span>
          <Icon name="chevron_right" />
        </button>
      )}
      <Tabs tabs={[{ id: 'friends', label: t('social.friends', 'Friends') }, { id: 'requests', label: t('social.requests', 'Requests') }, { id: 'chat', label: t('social.chat', 'Chat') }]} value={tab} onChange={setTab} badges={{ requests: d?.incoming.length ?? 0, chat: Object.values(unread).reduce((a, b) => a + b, 0) }} />
      {!d && <Skeleton n={4} />}
      {d && tab === 'friends' && (
        d.friends.length ? (
          <div className="list">
            {[...d.friends].sort((a, b) => Number(b.favourite) - Number(a.favourite) || Number(b.presence.state !== 'offline') - Number(a.presence.state !== 'offline')).map((f) => <FriendRow key={f.id} f={f} unread={unread[dmChannel(me.id, f.id)] ?? f.unread} />)}
          </div>
        ) : (
          <EmptyState icon="group_add" title={t('social.noFriends', 'No friends yet')} body={t('social.noFriendsBody', 'Share your friend code or add someone you raced with.')} action={<Button onClick={() => openAddFriend(d.friendCode)}>{t('social.add', 'Add')}</Button>} />
        )
      )}
      {d && tab === 'requests' && (
        <div className="list">
          {d.incoming.map((r) => (
            <div key={r.id} className="li">
              <Avatar name={r.displayName} level={r.level} />
              <span className="grow"><b>{r.displayName}</b></span>
              <Button size="s" variant="primary" onClick={async () => (await post(`/v1/friends/requests/${r.id}/accept`), refresh('/v1/friends'))}>{t('social.accept', 'Accept')}</Button>
              <Button size="s" onClick={async () => (await post(`/v1/friends/requests/${r.id}/decline`), refresh('/v1/friends'))}>{t('social.decline', 'Decline')}</Button>
            </div>
          ))}
          {d.outgoing.map((r) => (
            <div key={r.id} className="li">
              <Avatar name={r.displayName} />
              <span className="grow"><b>{r.displayName}</b> <span className="label muted">{t('social.sent', 'Sent')}</span></span>
              <Button size="s" variant="ghost" onClick={async () => (await del(`/v1/friends/requests/${r.id}`), refresh('/v1/friends'))}>{t('common.cancel', 'Cancel')}</Button>
            </div>
          ))}
          {!d.incoming.length && !d.outgoing.length && <div className="li label muted">{t('social.noRequests', 'No requests')}</div>}
        </div>
      )}
      {tab === 'chat' && (
        <div className="list">
          {me.clan && <ChannelRow icon="shield" title={t('chat.clan', 'Clan chat')} channel={`clan:${me.clan.id}`} />}
          <ChannelRow icon="location_on" title={t('chat.region', 'Regional chat')} channel={`region:${me.country}`} off={!me.settings.chatRegional} />
          <ChannelRow icon="public" title={t('chat.global', 'Global chat')} channel="global" off={!me.settings.chatGlobal} />
        </div>
      )}
    </Screen>
  );
}

function ChannelRow({ icon, title, channel, off }: { icon: string; title: string; channel: string; off?: boolean }) {
  const { t } = useTranslation();
  const unread = useChat((s) => s.unread[channel] ?? 0);
  return (
    <button className="li click" onClick={() => (off ? useNav.getState().push('/settings') : useNav.getState().push(`/chat/${encodeURIComponent(channel)}`))}>
      <Icon name={icon} />
      <span className="grow" style={{ textAlign: 'left' }}>{title}</span>
      {off ? <span className="label muted">{t('chat.offInSettings', 'Off in Settings')}</span> : unread > 0 && <span className="badge-dot">{unread}</span>}
      <Icon name="chevron_right" />
    </button>
  );
}

function FriendRow({ f, unread }: { f: FriendDto; unread: number }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const push = useNav((s) => s.push);
  const [menu, setMenu] = useState(false);
  return (
    <div className="li" style={{ flexWrap: 'wrap' }}>
      <Avatar name={f.displayName} level={f.level} />
      <span className="col tight grow" style={{ minWidth: 0 }}>
        <span className="row"><b className="ellipsis">{f.displayName}</b>{f.favourite && <Icon name="star" fill style={{ fontSize: 16, color: 'var(--c-coin)' }} />}</span>
        <span className="label muted row"><span className={`presence ${f.presence.state}`} />{t(`presence.${f.presence.state}`, PRESENCE[f.presence.state] ?? f.presence.state)}</span>
      </span>
      {f.presence.state === 'room' && f.presence.joinable && f.presence.roomId && (
        <Button size="s" variant="primary" onClick={() => void joinFriendRoom(f.id)}>{t('common.join', 'Join')}</Button>
      )}
      <Button size="s" icon="chat" aria-label={t('social.message', 'Message')} onClick={() => push(`/chat/${encodeURIComponent(dmChannel(me.id, f.id))}`, { name: f.displayName })}>{unread > 0 ? String(unread) : undefined}</Button>
      <Button size="s" variant="ghost" icon="more_vert" aria-label={t('common.more', 'More')} onClick={() => setMenu(!menu)} />
      {menu && (
        <div className="row wrap" style={{ width: '100%' }}>
          <Button size="s" icon="person" onClick={() => push(`/player/${f.id}`)}>{t('profile.view', 'Profile')}</Button>
          <Button size="s" icon="star" onClick={async () => (await post(`/v1/friends/${f.id}/favourite`, { on: !f.favourite }), refresh('/v1/friends'))}>{f.favourite ? t('social.unfav', 'Unfavourite') : t('social.fav', 'Favourite')}</Button>
          <Button size="s" icon="group_add" onClick={() => void inviteParty(f.id)}>{t('social.party', 'Party')}</Button>
          <Button size="s" icon="person_remove" onClick={() => openRemoveFriend(f.id, () => refresh('/v1/friends'))}>{t('social.remove', 'Remove')}</Button>
          <Button size="s" icon="block" onClick={() => openBlock(f.id, f.displayName, () => refresh('/v1/friends'))}>{t('block.short', 'Block')}</Button>
          <Button size="s" icon="flag" onClick={() => openReport({ type: 'player', id: f.id, name: f.displayName })}>{t('report.title', 'Report')}</Button>
        </div>
      )}
    </div>
  );
}

async function joinFriendRoom(friendId: string): Promise<void> {
  // The friend's room code comes from the server so a stale presence can't send us to the wrong room.
  const p = await get<{ roomCode?: string }>(`/v1/players/${friendId}`).catch(() => null);
  if (p?.roomCode) await startRoom(() => game.joinFriends(p.roomCode!), 'friends');
  else useUi.getState().toast({ text: i18next.t('social.roomClosed', 'That room is closed now.') });
}

async function inviteParty(friendId: string): Promise<void> {
  let party = await get<{ id: string } | null>('/v1/parties/me');
  if (!party) party = await post<{ id: string }>('/v1/parties', {});
  await post(`/v1/parties/${party.id}/invite`, { playerId: friendId });
  useUi.getState().toast({ text: i18next.t('social.partySent', 'Party invite sent'), kind: 'success' });
}

export function openAddFriend(myCode: string): void {
  useUi.getState().open({ title: i18next.t('social.addTitle', 'Add a friend'), content: (close) => <AddFriend myCode={myCode} close={close} /> });
}

function AddFriend({ myCode, close }: { myCode: string; close: () => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; displayName: string; level: number }[]>([]);
  const send = async (body: { friendCode?: string; playerId?: string }) => {
    try {
      await post('/v1/friends/requests', body);
      useUi.getState().toast({ text: t('social.requestSent', 'Friend request sent'), kind: 'success' });
      refresh('/v1/friends');
      close();
    } catch (e) {
      useUi.getState().toast({ text: (e as Error).message });
    }
  };
  return (
    <div className="col">
      <div className="card inset pad row between">
        <span className="col tight"><span className="label muted">{t('social.myCode', 'Your friend code')}</span><span className="display mono">{myCode}</span></span>
        <Button size="s" icon="content_copy" onClick={() => void navigator.clipboard?.writeText(myCode)}>{t('shop.copy', 'Copy')}</Button>
      </div>
      <Field label={t('social.theirCode', 'Their friend code')}>
        <div className="row"><input className="input grow mono" aria-label={t('social.theirCode', 'Their friend code')} maxLength={8} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /><Button disabled={code.length !== 8} onClick={() => void send({ friendCode: code })}>{t('social.send', 'Send')}</Button></div>
      </Field>
      <Field label={t('social.search', 'Search by name')}>
        <div className="row">
          <input className="input grow" aria-label={t('social.search', 'Search by name')} maxLength={32} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button icon="search" aria-label={t('social.search', 'Search by name')} disabled={q.trim().length < 2} onClick={async () => setFound((await get<{ items: { id: string; displayName: string; level: number }[] }>(`/v1/players/search?q=${encodeURIComponent(q.trim())}`)).items)} />
        </div>
      </Field>
      {found.map((p) => (
        <div key={p.id} className="row between"><span>{p.displayName} · {t('common.lvl', { n: p.level, defaultValue: 'LVL {{n}}' })}</span><Button size="s" onClick={() => void send({ playerId: p.id })}>{t('social.add', 'Add')}</Button></div>
      ))}
      <Button variant="ghost" onClick={close}>{t('common.close', 'Close')}</Button>
    </div>
  );
}
