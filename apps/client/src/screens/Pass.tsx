import { ITEMS_BY_ID } from '@inkwheel/catalog';
import type { PassResponse, RewardBundle } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum, itemName } from '../i18n/index.js';
import { post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { refreshMe } from '../app/boot.js';
import { useSession } from '../stores/session.js';
import { Bar, Button, Countdown, Icon, Screen, Skeleton } from '../ui/components.js';
import { confirmPurchase } from '../modals/dialogs.js';
import { showReward } from '../modals/reward.js';

function RewardCell({ r, claimed, ready, locked, onClaim }: { r: RewardBundle | null; claimed: boolean; ready: boolean; locked: boolean; onClaim: () => void }) {
  const { t } = useTranslation();
  if (!r) return <div className="pass-cell empty" />;
  const item = r.items?.[0] ? ITEMS_BY_ID.get(r.items[0]) : undefined;
  const label = item ? itemName(item.name) : r.gems ? `${fmtNum(r.gems)} ${t('common.gems', 'gems')}` : r.coins ? `${fmtNum(r.coins)} ${t('common.coins', 'coins')}` : r.chest ? t('pass.chest', 'Pass chest') : '';
  const icon = item ? 'checkroom' : r.gems ? 'diamond' : r.coins ? 'monetization_on' : 'inventory_2';
  return (
    <button className={`pass-cell${claimed ? ' claimed' : ''}${ready && !claimed ? ' ready' : ''}`} disabled={!ready || claimed} onClick={onClaim} aria-label={label}>
      <Icon name={claimed ? 'check_circle' : locked ? 'lock' : icon} fill style={{ color: r.gems ? 'var(--c-gem)' : r.coins ? 'var(--c-coin)' : 'var(--c-primary)' }} />
      <span className="label">{label}</span>
    </button>
  );
}

/** Season Pass (Stitch 09): free and Gold tracks, claim all, tier skips. */
export default function Pass() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const q = useApi<PassResponse>('/v1/pass');
  const [busy, setBusy] = useState(false);
  const p = q.data;
  if (!p) return <Screen title={t('nav.pass', 'Season Pass')}><Skeleton kind="card" n={4} /></Screen>;
  if (!p.open) return <Screen title={t('nav.pass', 'Season Pass')}><div className="card pad">{t('pass.opensIn', { n: p.opensInDays, defaultValue: 'The pass opens after {{n}} days of play.' })}</div></Screen>;
  const claim = async (body: { tier?: number; track?: 'free' | 'gold'; all?: boolean }) => {
    setBusy(true);
    try {
      const r = await post<{ rewards?: RewardBundle & { items?: string[] } }>('/v1/pass/claim', body, true);
      if (r.rewards) showReward(t('pass.claimed', 'Pass rewards'), r.rewards);
      refresh('/v1/pass', '/v1/inventory');
      await refreshMe();
    } finally {
      setBusy(false);
    }
  };
  const unclaimed = p.tiers.some((x) => x.tier <= p.tier && ((x.free && !p.claimedFree.includes(x.tier)) || (p.gold && x.gold && !p.claimedGold.includes(x.tier))));
  return (
    <Screen title={t('nav.pass', 'Season Pass')}>
      <div className="card pad col">
        <span className="label muted">{t('pass.season', { n: p.seasonNumber, defaultValue: 'Season {{n}}' })} · <Countdown to={p.endsAt} long /></span>
        <span className="headline">{t(`season.${p.theme}`, p.theme)}</span>
        <span className="title">{t('pass.tier', { n: p.tier, total: p.tiers.length, defaultValue: 'Tier {{n}} / {{total}}' })}</span>
        <Bar value={p.xpIntoTier} max={p.xpPerTier} tone="accent" label={t('pass.xp', 'Pass XP')} />
        <span className="label muted">{fmtNum(p.xpIntoTier)} / {fmtNum(p.xpPerTier)} XP</span>
      </div>
      <div className="pass-grid">
        <div className="pass-row head"><span>{t('pass.tierShort', 'Tier')}</span><span>{t('pass.free', 'Free')}</span><span>{t('pass.gold', 'Gold Pass')}</span></div>
        {p.tiers.map((x) => (
          <div key={x.tier} className={`pass-row${x.tier === p.tier + 1 ? ' current' : ''}`}>
            <span className="display">{x.tier}</span>
            <RewardCell r={x.free} claimed={p.claimedFree.includes(x.tier)} ready={x.tier <= p.tier} locked={x.tier > p.tier} onClaim={() => void claim({ tier: x.tier, track: 'free' })} />
            <RewardCell r={x.gold} claimed={p.claimedGold.includes(x.tier)} ready={p.gold && x.tier <= p.tier} locked={!p.gold || x.tier > p.tier} onClaim={() => void claim({ tier: x.tier, track: 'gold' })} />
          </div>
        ))}
      </div>
      <div className="actions" style={{ position: 'sticky', bottom: 0, background: 'var(--c-bg)', padding: '8px 0' }}>
        <Button variant="secondary" disabled={!unclaimed} loading={busy} onClick={() => void claim({ all: true })}>{t('pass.claimAll', 'Claim all')}</Button>
        {!p.gold && (
          <Button variant="primary" onClick={() => confirmPurchase({ title: t('shop.goldPass', 'Gold Pass'), price: p.goldPassGems, currency: 'gems', balance: me.wallet.gems, buy: async () => {
            await post('/v1/shop/buy', { kind: 'gold_pass' }, true);
            refresh('/v1/pass');
            await refreshMe();
          } })}>
            {t('pass.unlockGold', 'Unlock Gold Pass')} · <Icon name="diamond" fill /> {fmtNum(p.goldPassGems)}
          </Button>
        )}
        {p.skipsLeftThisWeek > 0 && p.tier < p.tiers.length && (
          <Button onClick={() => confirmPurchase({ title: t('pass.skip', 'Skip 1 tier'), price: p.skipGems, currency: 'gems', balance: me.wallet.gems, buy: async () => {
            await post('/v1/pass/skip', { tiers: 1 }, true);
            refresh('/v1/pass');
            await refreshMe();
          } })}>{t('pass.skip', 'Skip 1 tier')}</Button>
        )}
      </div>
    </Screen>
  );
}
