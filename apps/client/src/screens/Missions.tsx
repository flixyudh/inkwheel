import type { MissionDto, MissionsResponse, RewardBundle } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum, itemName } from '../i18n/index.js';
import { post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { refreshMe } from '../app/boot.js';
import { usePopups } from '../stores/popups.js';
import { useUi } from '../stores/ui.js';
import { Bar, Button, Countdown, Icon, Screen, Skeleton } from '../ui/components.js';
import { showReward } from '../modals/reward.js';

/** Missions: three daily, three weekly, rerolls, the daily gift and the daily chest. */
export default function Missions() {
  const { t } = useTranslation();
  const q = useApi<MissionsResponse>('/v1/missions');
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (k: string, f: () => Promise<void>) => {
    setBusy(k);
    try {
      await f();
      refresh('/v1/missions', '/v1/pass');
      await refreshMe();
    } finally {
      setBusy(null);
    }
  };
  const claim = (m: MissionDto) =>
    run(m.id, async () => {
      const r = await post<{ rewards: { coins: number; passXp: number; xp: number }; levelUp: unknown }>(`/v1/missions/${m.id}/claim`, {}, true);
      useUi.getState().toast({ text: t('missions.claimed', { coins: fmtNum(r.rewards.coins), defaultValue: '+{{coins}} coins' }), kind: 'success' });
      if (r.levelUp) usePopups.getState().push({ id: `level:m${m.id}`, kind: 'level_up', priority: 1, payload: r.levelUp });
    });
  const d = q.data;
  const list = (title: string, items: MissionDto[], resetAt: string) => (
    <div className="card">
      <div className="card-head">
        <span className="title">{title}</span>
        <span className="label">{t('missions.reset', 'New in')} <Countdown to={resetAt} /></span>
      </div>
      <div className="list" style={{ border: 0, borderRadius: 0 }}>
        {items.map((m) => {
          const done = m.progress >= m.target;
          return (
            <div key={m.id} className="li">
              <span className="col tight grow">
                <span className="body">{itemName(m.text)}</span>
                <Bar value={Math.min(m.progress, m.target)} max={m.target} tone={done ? 'good' : undefined} label={itemName(m.text)} />
                <span className="label muted">{Math.min(m.progress, m.target)} / {m.target} · +{fmtNum(m.rewards.coins)} {t('common.coins', 'coins')} · +{m.rewards.passXp} {t('pass.xp', 'Pass XP')}</span>
              </span>
              {m.claimed ? (
                <Icon name="check_circle" fill style={{ color: 'var(--c-good)' }} />
              ) : done ? (
                <Button size="s" variant="primary" loading={busy === m.id} onClick={() => void claim(m)}>{t('missions.claim', 'Claim')}</Button>
              ) : (
                <Button size="s" variant="ghost" icon="refresh" aria-label={t('missions.reroll', 'Swap mission')} disabled={!d || d.rerollsLeft <= 0} loading={busy === `r${m.id}`} onClick={() => void run(`r${m.id}`, async () => void (await post(`/v1/missions/${m.id}/reroll`, {}, true)))} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <Screen title={t('nav.missions', 'Missions')}>
      {!d ? (
        <Skeleton kind="card" n={2} />
      ) : (
        <>
          <div className="two">
            <button className="card mini" disabled={d.dailyGift.claimed} onClick={() => void run('gift', async () => {
              await post('/v1/daily/gift', {}, true);
              showReward(t('missions.gift', 'Daily gift'), { coins: d.dailyGift.coins });
            })}>
              <Icon name="featured_seasonal_and_gifts" fill style={{ color: 'var(--c-accent)', fontSize: 32 }} />
              <span className="title">{t('missions.gift', 'Daily gift')}</span>
              <span className="label muted">{d.dailyGift.claimed ? t('missions.comeBack', 'Come back tomorrow') : `+${fmtNum(d.dailyGift.coins)} ${t('common.coins', 'coins')}`}</span>
            </button>
            <button className="card mini" disabled={!d.dailyChest.ready || d.dailyChest.claimed} onClick={() => void run('chest', async () => {
              const r = await post<{ chest: RewardBundle & { items?: string[] } }>('/v1/daily/chest', {}, true);
              showReward(t('missions.chest', 'Daily chest'), r.chest);
            })}>
              <Icon name="redeem" fill style={{ color: 'var(--c-coin)', fontSize: 32 }} />
              <span className="title">{t('missions.chest', 'Daily chest')}</span>
              <span className="label muted">{d.dailyChest.claimed ? t('missions.comeBack', 'Come back tomorrow') : d.dailyChest.ready ? t('missions.chestReady', 'Ready to open') : t('missions.chestHow', 'Finish all 3 daily missions')}</span>
            </button>
          </div>
          {list(t('missions.daily', 'Daily'), d.daily, d.dailyResetAt)}
          {list(t('missions.weekly', 'Weekly'), d.weekly, d.weeklyResetAt)}
          <p className="label muted">{t('missions.rerolls', { n: d.rerollsLeft, defaultValue: '{{n}} swaps left today' })}</p>
        </>
      )}
    </Screen>
  );
}
