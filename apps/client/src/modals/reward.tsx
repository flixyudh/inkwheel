import { ITEMS_BY_ID } from '@inkwheel/catalog';
import type { RewardBundle } from '@inkwheel/proto';
import i18next, { fmtNum, itemName } from '../i18n/index.js';
import { useUi } from '../stores/ui.js';
import { Button, Confetti, Icon, ItemThumb } from '../ui/components.js';

/** The "You got" dialog after a chest, a claim or a purchase. */
export function showReward(title: string, r: RewardBundle & { items?: string[] }): void {
  const t = (k: string, d: string) => i18next.t(k, d);
  useUi.getState().open({
    title,
    content: (close) => (
      <div className="col center">
        <Confetti />
        <div className="row wrap center">
          {!!r.coins && <span className="pill"><Icon name="monetization_on" fill style={{ color: 'var(--c-coin)' }} /> +{fmtNum(r.coins)}</span>}
          {!!r.gems && <span className="pill"><Icon name="diamond" fill style={{ color: 'var(--c-gem)' }} /> +{fmtNum(r.gems)}</span>}
          {!!r.xp && <span className="pill"><Icon name="bolt" fill /> +{fmtNum(r.xp)} XP</span>}
          {!!r.passXp && <span className="pill"><Icon name="workspace_premium" fill /> +{fmtNum(r.passXp)}</span>}
        </div>
        {!!r.items?.length && (
          <div className="grid items" style={{ width: '100%' }}>
            {r.items.map((id) => (
              <div key={id} className={`item r-${ITEMS_BY_ID.get(id)?.rarity ?? 'common'}`}>
                <ItemThumb id={id} />
                <span className="name">{itemName(ITEMS_BY_ID.get(id)?.name)}</span>
              </div>
            ))}
          </div>
        )}
        <Button variant="primary" block onClick={close}>{t('common.nice', 'Nice!')}</Button>
      </div>
    ),
  });
}
