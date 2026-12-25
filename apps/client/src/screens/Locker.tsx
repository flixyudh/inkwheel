import { ITEMS, ITEMS_BY_ID, ITEM_SLOTS, type ItemSlot } from '@inkwheel/catalog';
import type { InventoryEntry, Loadout } from '@inkwheel/proto';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18next from 'i18next';
import { fmtNum, itemName } from '../i18n/index.js';
import { post, put } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { Button, Icon, ItemCard, Skeleton, Tabs } from '../ui/components.js';
import { PreviewStage } from '../locker/PreviewStage.js';
import { flavorLines } from '../locker/flavor.js';
import { collectionOf, rnd } from '../locker/util.js';
import { BottomNav, TopBar } from '../ui/shell.js';

const SOURCE_HINT: Record<string, string> = { shop: 'Shop', chest: 'Chests', pass: 'Season Pass', league: 'League reward', event: 'Event', level: 'Level reward', tour: 'World Tour', featured: 'Featured shop', starter: 'Starter' };

/** Locker (Stitch 07): every cosmetic by slot, owned or not; cosmetic only, equal stats. */
export default function Locker() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const [slot, setSlot] = useState<ItemSlot>('rider');
  const [sel, setSel] = useState<string | null>(null);
  const inv = useApi<{ items: InventoryEntry[] }>('/v1/inventory');
  const owned = useMemo(() => new Map((inv.data?.items ?? []).map((i) => [i.itemId, i])), [inv.data]);
  const newBySlot = useMemo(() => {
    const out: Partial<Record<ItemSlot, number>> = {};
    for (const i of inv.data?.items ?? []) if (i.isNew) {
      const s = ITEMS_BY_ID.get(i.itemId)?.slot;
      if (s) out[s] = (out[s] ?? 0) + 1;
    }
    return out;
  }, [inv.data]);
  useEffect(() => () => void post('/v1/inventory/seen', {}).then(() => refresh('/v1/inventory')).catch(() => undefined), []);

  const items = ITEMS.filter((i) => i.slot === slot && (!i.hidden || owned.has(i.id))).sort((a, b) => Number(owned.has(b.id)) - Number(owned.has(a.id)) || ['common', 'rare', 'epic', 'legendary', 'season'].indexOf(a.rarity) - ['common', 'rare', 'epic', 'legendary', 'season'].indexOf(b.rarity));
  const equipped = (id: string) => (slot === 'emote' ? me.loadout.emotes.includes(id) : (me.loadout as unknown as Record<string, string | null>)[slot] === id);
  // Full set: rider, vehicle, ink and trail from one set glow together.
  const setName = (['rider', 'vehicle', 'ink', 'trail'] as const).map((s) => (me.loadout[s] ? ITEMS_BY_ID.get(me.loadout[s]!)?.set : null));
  const fullSet = setName[0] && setName.every((x) => x === setName[0]) ? setName[0] : null;

  const equip = async (id: string) => {
    let body: Partial<Loadout>;
    if (slot === 'emote') {
      const cur = me.loadout.emotes;
      body = { emotes: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-4) };
    } else body = { [slot]: id };
    try {
      const l = await put<Loadout>('/v1/loadout', body);
      useSession.getState().setMe({ ...me, loadout: l });
    } catch (e) {
      useUi.getState().toast({ text: (e as Error).message });
    }
  };
  // Something is always on the stage: the equipped item of this tab, else the first one.
  const equippedId = slot === 'emote' ? me.loadout.emotes[0] : (me.loadout as unknown as Record<string, string | null>)[slot];
  const selected = (sel ? ITEMS_BY_ID.get(sel) : undefined) ?? (equippedId ? ITEMS_BY_ID.get(equippedId) : undefined) ?? items[0];
  const isOwned = !!selected && owned.has(selected.id);
  const lang = (i18next.language === 'id' ? 'id' : 'en') as 'en' | 'id';
  const flavor = selected ? flavorLines((k, d) => t(k, d))[selected.slot]?.[Math.floor(rnd(selected.id, 77) * 2)] : undefined;
  const collection = selected ? collectionOf(selected, lang) : null;
  const buyable = !!selected && (selected.sources.includes('shop') || selected.sources.includes('featured'));
  const cost = selected && (selected.coinPrice || selected.gemPrice) ? { coins: selected.coinPrice, gems: selected.gemPrice } : null;
  return (
    <div className="home tabpage locker-page">
      <TopBar />
      <div className="screen-body">
        <div className="row between">
          <h1 className="headline">{t('nav.locker', 'Locker')}</h1>
          <span className="chip">{owned.size} / {ITEMS.length}</span>
        </div>
        <p className="label muted">{t('locker.fair', 'Cosmetic only · everyone has equal stats')}</p>
        {fullSet && <div className="banner info">{t('locker.fullSet', 'Full set glow is on')}</div>}
        <div className="locker-split">
          <section className="locker-main" aria-label={t('locker.grid', 'Your cosmetics')}>
            <Tabs tabs={ITEM_SLOTS.map((s) => ({ id: s, label: t(`slot.${s}`, s[0]!.toUpperCase() + s.slice(1)) }))} value={slot} onChange={(s) => (setSlot(s), setSel(null))} badges={newBySlot} />
            {slot === 'emote' && <p className="label muted">{t('locker.emotes', 'Pick up to 4 emotes for races.')}</p>}
            {inv.isLoading ? (
              <Skeleton kind="grid" n={9} />
            ) : (
              <div className="grid items">
                {items.map((i) => (
                  <ItemCard key={i.id} id={i.id} owned={owned.has(i.id)} equipped={equipped(i.id)} isNew={owned.get(i.id)?.isNew} locked={!owned.has(i.id)} selected={selected?.id === i.id} onClick={() => setSel(i.id)} />
                ))}
              </div>
            )}
          </section>
          <aside className="locker-preview card" aria-label={t('locker.preview', 'Live preview')}>
            <PreviewStage item={selected ?? null} loadout={me.loadout} />
            {selected && (
              <div className="preview-info" key={selected.id}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className={`rar-tag r-${selected.rarity}`}>{t(`rarity.${selected.rarity}`, selected.rarity)}</span>
                  {collection && <span className="chip">{t('locker.set', { name: collection, defaultValue: '{{name}} Set' })}</span>}
                  <span className="chip">{t(`slot.${selected.slot}`, selected.slot)}</span>
                </div>
                <h2 className="title preview-name">{itemName(selected.name)}</h2>
                {flavor && <p className="label muted">{flavor}</p>}
                {!isOwned && (
                  <p className="label">
                    {cost && (
                      <span className="row wrap" style={{ gap: 10 }}>
                        {!!cost.coins && <span className="row" style={{ gap: 3 }}><Icon name="monetization_on" fill style={{ color: 'var(--c-coin)', fontSize: 16 }} /> {fmtNum(cost.coins)}</span>}
                        {!!cost.gems && <span className="row" style={{ gap: 3 }}><Icon name="diamond" fill style={{ color: 'var(--c-gem)', fontSize: 16 }} /> {fmtNum(cost.gems)}</span>}
                      </span>
                    )}
                    <span className="muted">{t('locker.from', 'From')}: {selected.sources.map((s) => t(`source.${s}`, SOURCE_HINT[s] ?? s)).join(', ')}</span>
                  </p>
                )}
                {isOwned ? (
                  <Button variant={equipped(selected.id) ? 'default' : 'primary'} block disabled={equipped(selected.id) && selected.slot !== 'emote'} icon={equipped(selected.id) ? 'check_circle' : 'checkroom'} onClick={() => void equip(selected.id)}>
                    {equipped(selected.id) ? (selected.slot === 'emote' ? t('locker.remove', 'Remove') : t('locker.equipped', 'Equipped')) : t('locker.equip', 'Equip')}
                  </Button>
                ) : buyable ? (
                  <Button variant="primary" block icon="storefront" onClick={() => useNav.getState().push('/shop')}>{t('locker.unlock', 'Unlock')} · {t('locker.viewShop', 'View in Shop')}</Button>
                ) : (
                  <Button block disabled icon="lock" reason={t('locker.earnOnly', 'Earn this by playing.')}>{t('locker.earnIt', 'Earn it in game')}</Button>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>
      <BottomNav />
    </div>
  );
}
