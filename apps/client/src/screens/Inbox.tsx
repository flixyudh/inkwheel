import type { InboxItem, RewardBundle } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDate, fmtNum } from '../i18n/index.js';
import { del, post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { game } from '../net/game.js';
import { refreshMe } from '../app/boot.js';
import { Button, Countdown, EmptyState, Icon, Screen, Skeleton } from '../ui/components.js';
import { showReward } from '../modals/reward.js';
import { startRoom } from './play.js';

const TYPE_ICON: Record<InboxItem['type'], string> = { reward: 'redeem', receipt: 'receipt_long', announcement: 'campaign', social: 'group', moderation: 'gavel', support: 'support_agent' };

/** Inbox: rewards to claim, receipts, announcements, social and support messages. */
export default function Inbox() {
  const { t, i18n } = useTranslation();
  const q = useApi<{ items: InboxItem[] }>('/v1/inbox');
  const [open, setOpen] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  const after = async () => {
    refresh('/v1/inbox');
    await refreshMe();
  };
  const text = (it: InboxItem, which: 'title' | 'body') => {
    const map = which === 'title' ? it.title : it.body;
    const key = which === 'title' ? it.titleKey : it.bodyKey;
    return t(key, { ...(it.params as Record<string, unknown>), defaultValue: map?.[i18n.language] ?? map?.en ?? key });
  };
  const claim = async (it: InboxItem) => {
    const r = await post<{ rewards?: RewardBundle }>(`/v1/inbox/${it.id}/claim`, {}, true);
    showReward(text(it, 'title'), r.rewards ?? it.rewards ?? {});
    await after();
  };
  const anyClaim = items.some((i) => i.rewards && !i.claimedAt);
  return (
    <Screen title={t('nav.inbox', 'Inbox')} right={anyClaim ? <Button size="s" variant="primary" onClick={async () => {
      const r = await post<{ rewards?: RewardBundle }>('/v1/inbox/claim-all', {}, true);
      showReward(t('inbox.claimedAll', 'Claimed'), r.rewards ?? {});
      await after();
    }}>{t('inbox.claimAll', 'Claim all')}</Button> : undefined}>
      {q.isLoading && <Skeleton n={5} />}
      {q.data && !items.length && <EmptyState icon="inbox" title={t('inbox.empty', 'Nothing here yet')} />}
      <div className="list">
        {items.map((it) => (
          <div key={it.id} className="li" style={{ flexWrap: 'wrap', fontWeight: it.readAt ? 400 : 700 }}>
            <Icon name={TYPE_ICON[it.type]} fill style={{ color: 'var(--c-primary)' }} />
            <button className="col tight grow" style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer', padding: 0, minWidth: 0 }} onClick={() => {
              setOpen(open === it.id ? null : it.id);
              if (!it.readAt) void post(`/v1/inbox/${it.id}/read`, {}).then(() => refresh('/v1/inbox'));
            }}>
              <span className="body">{text(it, 'title')}</span>
              <span className="label muted">{fmtDate(it.createdAt)}{it.expiresAt ? <> · {t('inbox.expires', 'expires in')} <Countdown to={it.expiresAt} /></> : null}</span>
            </button>
            {it.rewards && !it.claimedAt && <Button size="s" variant="primary" onClick={() => void claim(it)}>{t('missions.claim', 'Claim')}</Button>}
            {it.action?.kind === 'friend_request' && <Button size="s" onClick={async () => (await post(`/v1/friends/requests/${it.action!.ref}/accept`), await after())}>{t('social.accept', 'Accept')}</Button>}
            {it.action?.kind === 'clan_invite' && <Button size="s" onClick={async () => (await post(`/v1/clans/${it.action!.ref}/join`), await after())}>{t('clan.join', 'Join')}</Button>}
            {it.action?.kind === 'room_invite' && <Button size="s" onClick={() => void startRoom(() => game.joinFriends(it.action!.ref), 'friends')}>{t('common.join', 'Join')}</Button>}
            {!it.broadcast && (it.claimedAt || !it.rewards) && <Button size="s" variant="ghost" icon="delete" aria-label={t('common.delete', 'Delete')} onClick={async () => (await del(`/v1/inbox/${it.id}`), refresh('/v1/inbox'))} />}
            {open === it.id && (
              <div className="body" style={{ width: '100%', whiteSpace: 'pre-wrap', paddingLeft: 36 }}>
                {text(it, 'body')}
                {it.rewards && (
                  <div className="label muted">{[it.rewards.coins && `+${fmtNum(it.rewards.coins)} ${t('common.coins', 'coins')}`, it.rewards.gems && `+${fmtNum(it.rewards.gems)} ${t('common.gems', 'gems')}`, it.rewards.items?.length && t('inbox.items', { n: it.rewards.items.length, defaultValue: '{{n}} items' })].filter(Boolean).join(' · ')}</div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </Screen>
  );
}
