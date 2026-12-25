import { ITEMS_BY_ID } from '@inkwheel/catalog';
import type { DonationCode, ShopResponse } from '@inkwheel/proto';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDate, fmtIdr, fmtNum, fmtTime, itemName } from '../i18n/index.js';
import { post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { adsPossible, showRewarded } from '../net/ads.js';
import { refreshMe } from '../app/boot.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { usePopups } from '../stores/popups.js';
import { useUi } from '../stores/ui.js';
import { Button, Countdown, ErrorInline, Icon, ItemCard, ItemThumb, Skeleton, Tabs } from '../ui/components.js';
import { BottomNav, TopBar } from '../ui/shell.js';
import { confirmPurchase, openLinkAccount } from '../modals/dialogs.js';
import { showReward } from '../modals/reward.js';
import { ChestsTab } from './ShopChests.js';

type Tab = 'items' | 'chests' | 'gems' | 'event';

/** Shop (Stitch 08): featured offers, the daily rotation, gems by donation, Gold Pass and No ads. */
export default function Shop({ params }: { params: Record<string, string> }) {
  const { t, i18n } = useTranslation();
  const me = useSession((s) => s.me)!;
  const [tab, setTab] = useState<Tab>(params.tab === 'gems' ? 'gems' : params.tab === 'chests' ? 'chests' : 'items');
  const q = useApi<ShopResponse>('/v1/shop');
  useEffect(() => {
    usePopups.getState().setContext('menu');
  }, []);

  const buy = (title: string, body: { kind: string; id?: string; currency?: 'coins' | 'gems' | 'tickets' }, price: number, currency: 'coins' | 'gems' | 'tickets', preview?: string) => {
    const balance = currency === 'coins' ? me.wallet.coins : currency === 'gems' ? me.wallet.gems : (me.wallet.eventTickets[q.data?.event?.id ?? ''] ?? 0);
    if (balance < price && currency === 'gems') {
      setTab('gems');
      useUi.getState().toast({ text: t('shop.needGems', 'Not enough gems yet. You can get more here.') });
      return;
    }
    confirmPurchase({
      title,
      price,
      currency,
      balance,
      preview: preview ? <div className="center"><ItemThumb id={preview} size={96} /></div> : undefined,
      buy: async () => {
        await post('/v1/shop/buy', body, true);
        await refreshMe();
        refresh('/v1/shop', '/v1/inventory', '/v1/pass');
        useUi.getState().toast({ text: t('shop.bought', 'It’s yours!'), kind: 'success' });
      },
    });
  };

  const d = q.data;
  return (
    <div className="home tabpage">
      <TopBar />
      <div className="screen-body">
        <h1 className="headline">{t('nav.shop', 'Shop')}</h1>
        <Tabs tabs={[{ id: 'items', label: t('shop.items', 'Items') }, ...(d?.chests.enabled ? [{ id: 'chests' as const, label: t('shop.chests', 'Chests') }] : []), { id: 'gems', label: t('shop.gems', 'Gems') }, ...(d?.event ? [{ id: 'event' as const, label: t('shop.event', 'Event') }] : [])]} value={tab} onChange={setTab} />
        {q.isLoading && <Skeleton kind="card" n={3} />}
        {q.isError && <ErrorInline message={t('errors.load', 'Could not load. Check your connection.')} onRetry={() => void q.refetch()} />}
        {d && tab === 'items' && (
          <>
            {d.featured.map((f) => (
              <div key={f.id} className="card">
                <div className="card-head">
                  <span className="title">{f.name[i18n.language] ?? f.name.en}</span>
                  <span className="label">{t('shop.endsIn', 'Ends in')} <Countdown to={f.endsAt} /></span>
                </div>
                <div className="row wrap" style={{ padding: 12 }}>
                  {f.items.map((id) => <ItemThumb key={id} id={id} size={64} />)}
                </div>
                <div className="row between" style={{ padding: '0 12px 12px' }}>
                  <span className="label muted">{f.items.map((id) => itemName(ITEMS_BY_ID.get(id)?.name)).join(', ')}</span>
                  <Button variant="primary" disabled={f.bought >= f.limit} onClick={() => buy(f.name[i18n.language] ?? f.name.en ?? '', { kind: 'offer', id: f.id, currency: 'gems' }, f.gemPrice, 'gems')}>
                    <Icon name="diamond" fill /> {fmtNum(f.gemPrice)}
                  </Button>
                </div>
              </div>
            ))}
            <div className="row between">
              <span className="title">{t('shop.daily', 'Daily rotation')}</span>
              <span className="label mono"><Countdown to={d.refreshAt} /></span>
            </div>
            <div className="grid items">
              {d.daily.map((it) => {
                const item = ITEMS_BY_ID.get(it.itemId);
                const cur: 'coins' | 'gems' = it.coinPrice !== null ? 'coins' : 'gems';
                const price = (cur === 'coins' ? it.coinPrice : it.gemPrice) ?? 0;
                return (
                  <ItemCard
                    key={it.itemId}
                    id={it.itemId}
                    owned={it.owned}
                    equipped={it.owned}
                    onClick={() => !it.owned && buy(itemName(item?.name), { kind: 'item', id: it.itemId, currency: cur }, price, cur, it.itemId)}
                    price={<span className="label row"><Icon name={cur === 'coins' ? 'monetization_on' : 'diamond'} fill style={{ fontSize: 14, color: cur === 'coins' ? 'var(--c-coin)' : 'var(--c-gem)' }} />{it.owned ? t('shop.owned', 'Owned') : fmtNum(price)}</span>}
                  />
                );
              })}
            </div>
            {d.freeCoins.left > 0 && adsPossible() && !me.noAds && <FreeCoins amount={d.freeCoins.amount} left={d.freeCoins.left} />}
          </>
        )}
        {d && tab === 'chests' && <ChestsTab d={d} setTab={setTab} />}
        {d && tab === 'gems' && <GemsTab d={d} buy={buy} />}
        {d && tab === 'event' && d.event && (
          <>
            <p className="label">{t('shop.tickets', { n: d.event.tickets, defaultValue: 'You have {{n}} event tickets' })}</p>
            <div className="grid items">
              {d.event.items.map((it) => (
                <ItemCard key={it.itemId} id={it.itemId} owned={it.owned} equipped={it.owned} onClick={() => !it.owned && buy(itemName(ITEMS_BY_ID.get(it.itemId)?.name), { kind: 'event_item', id: it.itemId, currency: 'tickets' }, it.price, 'tickets', it.itemId)} price={<span className="label">{it.owned ? t('shop.owned', 'Owned') : `${it.price} 🎟`}</span>} />
              ))}
            </div>
          </>
        )}
        <p className="label muted">{t('shop.fair', 'Everything here is cosmetic. Gems can’t be turned back into money.')} <button className="btn ghost s" onClick={() => useNav.getState().push('/legal/terms')}>{t('settings.terms', 'Terms')}</button></p>
      </div>
      <BottomNav />
    </div>
  );
}

function FreeCoins({ amount, left }: { amount: number; left: number }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <div className="card pad row">
      <Icon name="smart_display" style={{ fontSize: 32, color: 'var(--c-coin)' }} />
      <span className="col tight grow">
        <span className="title">{t('shop.freeCoins', { n: amount, defaultValue: 'Watch an ad for {{n}} coins' })}</span>
        <span className="label muted">{t('shop.left', { n: left, defaultValue: '{{n}} left today' })}</span>
      </span>
      <Button loading={busy} onClick={async () => {
        setBusy(true);
        try {
          if (await showRewarded('shop_free_coins')) {
            await refreshMe();
            refresh('/v1/shop');
          }
        } finally {
          setBusy(false);
        }
      }}>{t('shop.watch', 'Watch')}</Button>
    </div>
  );
}

function GemsTab({ d, buy }: { d: ShopResponse; buy: (title: string, body: { kind: string; id?: string; currency?: 'coins' | 'gems' }, price: number, currency: 'coins' | 'gems') => void }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const g = d.gems;
  const pass = useApi<{ gold: boolean }>('/v1/pass');
  return (
    <>
      <DonationCard d={d} />
      <span className="title">{t('shop.spendGems', 'Spend gems')}</span>
      <div className="list">
        {g.starter && !g.starter.bought && (
          <div className="li">
            <ItemThumb id={g.starter.item} size={48} />
            <span className="col tight grow">
              <span className="title">{t('shop.starter', 'Starter pack')}</span>
              <span className="label muted">{itemName(ITEMS_BY_ID.get(g.starter.item)?.name)} + {fmtNum(g.starter.coins)} {t('common.coins', 'coins')}{g.starter.availableUntil ? ` · ${t('shop.until', 'until')} ${fmtDate(g.starter.availableUntil)}` : ''}</span>
            </span>
            <Button variant="primary" onClick={() => buy(t('shop.starter', 'Starter pack'), { kind: 'starter' }, g.starter!.gems, 'gems')}><Icon name="diamond" fill /> {fmtNum(g.starter.gems)}</Button>
          </div>
        )}
        <div className="li">
          <Icon name="workspace_premium" fill style={{ fontSize: 40, color: 'var(--c-coin)' }} />
          <span className="col tight grow"><span className="title">{t('shop.goldPass', 'Gold Pass')}</span><span className="label muted">{t('shop.goldPassSub', 'Gold rewards on every tier this season')}</span></span>
          <Button variant="primary" disabled={pass.data?.gold} onClick={() => buy(t('shop.goldPass', 'Gold Pass'), { kind: 'gold_pass' }, g.goldPass, 'gems')}>{pass.data?.gold ? t('shop.owned', 'Owned') : <><Icon name="diamond" fill /> {fmtNum(g.goldPass)}</>}</Button>
        </div>
        <div className="li">
          <Icon name="rocket_launch" fill style={{ fontSize: 40, color: 'var(--c-accent)' }} />
          <span className="col tight grow"><span className="title">{t('shop.goldPassPlus', 'Gold Pass + 10 tiers')}</span><span className="label muted">{t('shop.goldPassPlusSub', 'Gold Pass and a 10-tier head start')}</span></span>
          <Button variant="primary" disabled={pass.data?.gold} onClick={() => buy(t('shop.goldPassPlus', 'Gold Pass + 10 tiers'), { kind: 'gold_pass_plus' }, g.goldPassPlus, 'gems')}>{pass.data?.gold ? t('shop.owned', 'Owned') : <><Icon name="diamond" fill /> {fmtNum(g.goldPassPlus)}</>}</Button>
        </div>
        <div className="li">
          <Icon name="block" style={{ fontSize: 40 }} />
          <span className="col tight grow"><span className="title">{t('shop.noAds', 'No ads forever')}</span><span className="label muted">{t('shop.noAdsSub', 'No ads between races. Rewarded ads stay optional.')}</span></span>
          <Button variant="primary" disabled={me.noAds} onClick={() => buy(t('shop.noAds', 'No ads forever'), { kind: 'no_ads' }, g.noAds, 'gems')}>{me.noAds ? t('shop.owned', 'Owned') : <><Icon name="diamond" fill /> {fmtNum(g.noAds)}</>}</Button>
        </div>
      </div>
    </>
  );
}

/**
 * Gems by donation (Saweria first): the player gets an order code, donates any amount on the page
 * with the code in the message, and gems arrive by themselves. 30% is kept; Rp1,000 gives 7 gems.
 */
function DonationCard({ d }: { d: ShopResponse }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const [code, setCode] = useState<DonationCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const don = d.donation;
  useEffect(() => {
    const on = (e: Event) => {
      const o = (e as CustomEvent<{ gems: number; amountIdr: number; failed?: boolean; reason?: string }>).detail;
      if (o.failed) useUi.getState().toast({ text: t('shop.orderFailed', 'We couldn’t match a donation. Support can help.') });
      else showReward(t('shop.gemsArrived', 'Gems arrived'), { gems: o.gems });
      refresh('/v1/orders');
    };
    window.addEventListener('iw:order', on);
    return () => window.removeEventListener('iw:order', on);
  }, [t]);
  if (!don.enabled || !don.providers.length) {
    return <div className="card pad label muted">{t('shop.donationsOff', 'Getting gems isn’t available right now.')}</div>;
  }
  const examples = [10_000, 25_000, 50_000, 100_000];
  const gemsFor = (idr: number) => Math.floor((idr * (100 - don.cutPercent)) / 100 / don.rupiahPerGem);
  const get = async () => {
    setErr(null);
    if (me.isGuest) return openLinkAccount();
    setBusy(true);
    try {
      setCode(await post<DonationCode>('/v1/orders', { provider: don.providers[0]!.id }, true));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card pad col">
      <div className="row">
        <Icon name="diamond" fill style={{ fontSize: 36, color: 'var(--c-gem)' }} />
        <span className="col tight grow">
          <span className="title">{t('shop.getGems', 'Get gems by supporting Inkwheel')}</span>
          <span className="label muted">{t('shop.rate', { gems: gemsFor(1000), idr: fmtIdr(1000), defaultValue: '{{idr}} gives {{gems}} gems' })}</span>
        </span>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        {examples.map((x) => (
          <div key={x} className="card flat pad center col" style={{ gap: 0 }}>
            <span className="title mono">{fmtIdr(x)}</span>
            <span className="label row"><Icon name="diamond" fill style={{ fontSize: 14, color: 'var(--c-gem)' }} />{fmtNum(gemsFor(x))}</span>
          </div>
        ))}
      </div>
      {!code ? (
        <>
          <Button variant="primary" loading={busy} onClick={() => void get()}>{me.isGuest ? t('shop.linkFirst', 'Link an account to get gems') : t('shop.getCode', 'Get my order code')}</Button>
          {err && <p className="label" style={{ color: 'var(--c-bad)' }}>{err}</p>}
        </>
      ) : (
        <div className="col">
          <div className="label">{t('shop.step1', '1. Copy your code')}</div>
          <div className="row between card inset pad">
            <span className="display mono" style={{ fontSize: 26, letterSpacing: 3 }}>{code.code}</span>
            <Button size="s" icon="content_copy" onClick={() => void navigator.clipboard?.writeText(code.code).then(() => useUi.getState().toast({ text: t('room.copied', 'Copied') }))}>{t('shop.copy', 'Copy')}</Button>
          </div>
          <div className="label">{t('shop.step2', { min: fmtIdr(code.minIdr), defaultValue: '2. Donate any amount from {{min}} and paste the code in the message' })}</div>
          {code.pageUrl ? (
            <a className="btn secondary block" href={code.pageUrl} target="_blank" rel="noopener noreferrer">{t('shop.openSaweria', 'Open Saweria')} <Icon name="open_in_new" /></a>
          ) : (
            <p className="label muted">{t('shop.noPage', 'The donation page isn’t set up yet.')}</p>
          )}
          <div className="label">{t('shop.step3', '3. Gems arrive here in a minute or two. We’ll let you know.')}</div>
          <div className="label muted">{t('shop.codeExpires', { date: `${fmtDate(code.expiresAt)} ${fmtTime(code.expiresAt)}`, defaultValue: 'Code works until {{date}}. No code in the message means a person checks it by hand.' })}</div>
        </div>
      )}
      <Button variant="ghost" size="s" onClick={() => useNav.getState().push('/support', { topic: 'payment' })}>{t('shop.help', 'Donated and no gems? Get help')}</Button>
    </div>
  );
}
