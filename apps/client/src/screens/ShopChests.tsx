import type { ShopResponse } from '@inkwheel/proto';
import { useTranslation } from 'react-i18next';
import { fmtNum } from '../i18n/index.js';
import { refreshMe } from '../app/boot.js';
import { post } from '../net/api.js';
import { refresh } from '../net/hooks.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { Button, Icon } from '../ui/components.js';
import { confirmPurchase } from '../modals/dialogs.js';
import { showReward } from '../modals/reward.js';

type Kind = ShopResponse['chests']['kinds'][number];
const RARITIES = ['common', 'rare', 'epic', 'legendary'];
const RARITY_COLOR: Record<string, string> = { common: 'var(--c-ink-2)', rare: 'var(--c-rare)', epic: 'var(--c-epic)', legendary: 'var(--c-legendary)' };

/** Shop chests: Regular (coins) and Premium (gems), opened once or ten at a time, with the odds shown before buying. */
export function ChestsTab({ d, setTab }: { d: ShopResponse; setTab: (t: 'gems') => void }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;

  const open = (k: Kind, count: 1 | 10) => {
    const price = count === 10 ? k.tenPrice : k.price;
    const balance = k.currency === 'coins' ? me.wallet.coins : me.wallet.gems;
    if (balance < price && k.currency === 'gems') {
      setTab('gems');
      useUi.getState().toast({ text: t('shop.needGems', 'Not enough gems yet. You can get more here.') });
      return;
    }
    const name = k.kind === 'premium' ? t('chest.premium', 'Premium chest') : t('chest.regular', 'Regular chest');
    confirmPurchase({
      title: count === 10 ? t('chest.openTen', { name, defaultValue: '{{name}} ×10' }) : name,
      price,
      currency: k.currency,
      balance,
      preview: <Odds k={k} compact />,
      buy: async () => {
        const r = await post<{ pulls: string[]; refundCoins: number }>('/v1/shop/buy', { kind: k.kind === 'premium' ? 'chest_premium' : 'chest_regular', count }, true);
        await refreshMe();
        refresh('/v1/shop', '/v1/inventory');
        // The reveal opens once the confirm dialog has closed.
        setTimeout(() => showReward(name, { items: r.pulls, coins: r.refundCoins }), 60);
      },
    });
  };

  return (
    <>
      <p className="label muted">{t('chest.intro', 'Each open gives random items. The odds are shown here, before you buy. An item you already own turns into coins.')}</p>
      {d.chests.kinds.map((k) => (
        <div key={k.kind} className="card" data-testid={`chest-${k.kind}`}>
          <div className="card-head">
            <span className="title">{k.kind === 'premium' ? t('chest.premium', 'Premium chest') : t('chest.regular', 'Regular chest')}</span>
            <span className="label muted">{k.kind === 'premium' ? t('chest.premiumHint', 'Rare or better, every time') : t('chest.regularHint', 'Bought with coins')}</span>
          </div>
          <div className="col" style={{ padding: 12 }}>
            <Odds k={k} />
            {k.pity > 0 && (
              <div className="col tight">
                <div className="row between label">
                  <span>{t('chest.pity', 'Legendary guaranteed')}</span>
                  <span className="mono">{Math.min(k.opens, k.pity)} / {k.pity}</span>
                </div>
                <div className="bar accent" style={{ width: '100%' }}><i style={{ width: `${Math.min(100, (k.opens / k.pity) * 100)}%` }} /></div>
              </div>
            )}
            <p className="label muted">{t('chest.tenHint', { rarity: t(`rarity.${k.tenMin}`, k.tenMin), defaultValue: 'Open ×10 costs the same as 9 and holds at least one {{rarity}} or better.' })}</p>
            {!k.available ? (
              <p className="label">{t('chest.locked', 'Premium chests are not available for this account.')}</p>
            ) : (
              <div className="row" style={{ gap: 8 }}>
                <Button variant="primary" block onClick={() => open(k, 1)}>
                  {t('chest.open1', 'Open ×1')} · <Icon name={k.currency === 'coins' ? 'monetization_on' : 'diamond'} fill /> {fmtNum(k.price)}
                </Button>
                <Button variant="primary" block onClick={() => open(k, 10)}>
                  {t('chest.open10', 'Open ×10')} · <Icon name={k.currency === 'coins' ? 'monetization_on' : 'diamond'} fill /> {fmtNum(k.tenPrice)}
                </Button>
              </div>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

function Odds({ k, compact }: { k: Kind; compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="row wrap" style={{ gap: compact ? 6 : 8 }} aria-label={t('chest.odds', 'Drop odds')}>
      {RARITIES.filter((r) => (k.odds[r] ?? 0) > 0).map((r) => (
        <span key={r} className="pill" style={{ borderColor: RARITY_COLOR[r] }}>
          <span style={{ color: RARITY_COLOR[r], fontWeight: 800 }}>{t(`rarity.${r}`, r)}</span> {k.odds[r]}%
        </span>
      ))}
    </div>
  );
}
