import { useTranslation } from 'react-i18next';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { Avatar, CurrencyPill, Icon } from './components.js';

/** Top bar on Home and the tab screens: player, coins, gems, inbox, social and settings. */
export function TopBar() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me);
  const badges = useSession((s) => s.badges);
  const push = useNav((s) => s.push);
  if (!me) return null;
  return (
    <header className="topbar">
      <button className="row me" onClick={() => push('/profile')} title={t('nav.profile', 'Profile')}>
        <Avatar name={me.displayName} level={me.level} />
        <span className="col tight">
          <span className="label muted">{t('common.lvl', { n: me.level, defaultValue: 'LVL {{n}}' })}</span>
          <span className="title">{me.displayName}</span>
        </span>
      </button>
      <span className="grow" />
      <CurrencyPill kind="coins" value={me.wallet.coins} onClick={() => push('/shop', { tab: 'coins' })} />
      <CurrencyPill kind="gems" value={me.wallet.gems} onClick={() => push('/shop', { tab: 'gems' })} />
      <IconBtn icon="mail" label={t('nav.inbox', 'Inbox')} badge={badges.inbox} onClick={() => push('/inbox')} />
      <IconBtn icon="group" label={t('nav.social', 'Social')} badge={badges.social} onClick={() => push('/social')} />
      <IconBtn icon="settings" label={t('nav.settings', 'Settings')} onClick={() => push('/settings')} />
    </header>
  );
}

export function IconBtn({ icon, label, badge, onClick }: { icon: string; label: string; badge?: number; onClick: () => void }) {
  return (
    <button className="btn icon-only s iconbtn" aria-label={badge ? `${label} (${badge})` : label} onClick={onClick}>
      <Icon name={icon} />
      {!!badge && <span className="badge-dot">{badge > 99 ? '99+' : badge}</span>}
    </button>
  );
}

const TABS = [
  ['/', 'home', 'nav.home', 'Home'],
  ['/tour', 'map', 'nav.tour', 'Tour'],
  ['/locker', 'checkroom', 'nav.locker', 'Locker'],
  ['/shop', 'storefront', 'nav.shop', 'Shop'],
] as const;

/** Bottom navigation from the Stitch screens: Home, Tour, Locker, Shop. */
export function BottomNav() {
  const { t } = useTranslation();
  const top = useNav((s) => s.stack[s.stack.length - 1]!.path);
  const badges = useSession((s) => s.badges);
  const go = (p: string) => (p === '/' ? useNav.getState().reset() : useNav.getState().reset(p));
  return (
    <nav className="bottomnav" aria-label={t('nav.main', 'Main')}>
      {TABS.map(([p, icon, k, d]) => (
        <button key={p} aria-current={top === p ? 'page' : undefined} onClick={() => go(p)}>
          <Icon name={icon} fill={top === p} />
          <span>{t(k, d)}</span>
          {p === '/shop' && !!badges.shop && <span className="badge-dot" />}
        </button>
      ))}
    </nav>
  );
}

/** Desktop header from the Stitch desktop screens: logo, main navigation, player, wallet and settings. Shown at 900 px and wider (CSS). */
export function DesktopHeader() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me);
  const badges = useSession((s) => s.badges);
  const top = useNav((s) => s.stack[s.stack.length - 1]!.path);
  const push = useNav((s) => s.push);
  if (!me) return null;
  const go = (p: string) => (p === '/' ? useNav.getState().reset() : useNav.getState().reset(p));
  return (
    <header className="deskhead">
      <div className="deskhead-in">
        <button className="brand" onClick={() => go('/')} aria-label={t('app.name', 'Inkwheel')}>
          <span className="logo"><Icon name="gesture" /></span>
          <span className="headline">{t('app.name', 'Inkwheel')}</span>
        </button>
        <nav className="desknav" aria-label={t('nav.main', 'Main')}>
          {TABS.map(([p, icon, k, d]) => (
            <button key={p} aria-current={top === p ? 'page' : undefined} onClick={() => go(p)}>
              <Icon name={icon} fill={top === p} />
              <span>{t(k, d)}</span>
              {p === '/shop' && !!badges.shop && <span className="badge-dot" />}
            </button>
          ))}
        </nav>
        <span className="grow" />
        <button className="row me" onClick={() => push('/profile')} title={t('nav.profile', 'Profile')}>
          <Avatar name={me.displayName} level={me.level} />
          <span className="title">{me.displayName}</span>
        </button>
        <CurrencyPill kind="coins" value={me.wallet.coins} onClick={() => push('/shop', { tab: 'coins' })} />
        <CurrencyPill kind="gems" value={me.wallet.gems} onClick={() => push('/shop', { tab: 'gems' })} />
        <IconBtn icon="mail" label={t('nav.inbox', 'Inbox')} badge={badges.inbox} onClick={() => push('/inbox')} />
        <IconBtn icon="group" label={t('nav.social', 'Social')} badge={badges.social} onClick={() => push('/social')} />
        <IconBtn icon="settings" label={t('nav.settings', 'Settings')} onClick={() => push('/settings')} />
      </div>
    </header>
  );
}
