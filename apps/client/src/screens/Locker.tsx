import { ITEMS, ITEMS_BY_ID, ITEM_SLOTS, type ItemSlot } from '@inkwheel/catalog';
import type { InventoryEntry, Loadout } from '@inkwheel/proto';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { itemName } from '../i18n/index.js';
import { post, put } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { ItemCard, Skeleton, Tabs } from '../ui/components.js';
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
  const selected = sel ? ITEMS_BY_ID.get(sel) : undefined;
  return (
    <div className="home tabpage">
      <TopBar />
      <div className="screen-body">
        <div className="row between">
          <h1 className="headline">{t('nav.locker', 'Locker')}</h1>
          <span className="chip">{owned.size} / {ITEMS.length}</span>
        </div>
        <p className="label muted">{t('locker.fair', 'Cosmetic only · everyone has equal stats')}</p>
        {fullSet && <div className="banner info">{t('locker.fullSet', 'Full set glow is on')}</div>}
        <Tabs tabs={ITEM_SLOTS.map((s) => ({ id: s, label: t(`slot.${s}`, s[0]!.toUpperCase() + s.slice(1)) }))} value={slot} onChange={(s) => (setSlot(s), setSel(null))} badges={newBySlot} />
        {slot === 'emote' && <p className="label muted">{t('locker.emotes', 'Pick up to 4 emotes for races.')}</p>}
        {inv.isLoading ? (
          <Skeleton kind="grid" n={9} />
        ) : (
          <div className="grid items">
            {items.map((i) => (
              <ItemCard key={i.id} id={i.id} owned={owned.has(i.id)} equipped={equipped(i.id)} isNew={owned.get(i.id)?.isNew} locked={!owned.has(i.id)} selected={sel === i.id} onClick={() => setSel(i.id)} />
            ))}
          </div>
        )}
        {selected && (
          <div className="card pad row" style={{ position: 'sticky', bottom: 0 }}>
            <span className="col tight grow">
              <span className="label muted">{t(`rarity.${selected.rarity}`, selected.rarity).toUpperCase()}</span>
              <span className="title">{itemName(selected.name)}</span>
              {!owned.has(selected.id) && <span className="label muted">{t('locker.from', 'From')}: {selected.sources.map((s) => t(`source.${s}`, SOURCE_HINT[s] ?? s)).join(', ')}</span>}
            </span>
            {owned.has(selected.id) ? (
              <button className="btn secondary" onClick={() => void equip(selected.id)}>{equipped(selected.id) ? (slot === 'emote' ? t('locker.remove', 'Remove') : t('locker.equipped', 'Equipped')) : t('locker.equip', 'Equip')}</button>
            ) : selected.sources.includes('shop') || selected.sources.includes('featured') ? (
              <button className="btn primary" onClick={() => useNav.getState().push('/shop')}>{t('nav.shop', 'Shop')}</button>
            ) : null}
          </div>
        )}
      </div>
      <BottomNav />
    </div>
  );
}
