import { lazy, Suspense, useEffect, type ComponentType, type LazyExoticComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNav, match } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { usePopups } from '../stores/popups.js';
import { useRace } from '../stores/race.js';
import { onApiError } from '../net/api.js';
import { world } from '../game/engine.js';
import { showMenu } from '../game/scenes.js';
import { DialogHost, PopupHost, ToastHost } from './hosts.js';
import { DesktopHeader } from '../ui/shell.js';
import { SystemScreen } from '../screens/System.js';
import { Skeleton } from '../ui/components.js';
import { useUi } from '../stores/ui.js';
import { bootAndEnter, bootApp, startGuest } from './boot.js';
import { getToken } from '../net/api.js';
import SignIn from '../screens/SignIn.js';

type Lazy = LazyExoticComponent<ComponentType<{ params: Record<string, string> }>>;
const L = (f: () => Promise<{ default: ComponentType<{ params: Record<string, string> }> }>): Lazy => lazy(f);

/** Route table (Client UI spec, Screen map). Each screen loads when first opened. */
const ROUTES: [string, Lazy, { overCanvas?: boolean; context?: 'home' | 'results' | 'menu' | 'race' | 'room' }][] = [
  ['/', L(() => import('../screens/Home.js')), { overCanvas: true, context: 'home' }],
  ['/play', L(() => import('../screens/ModePicker.js')), {}],
  ['/room', L(() => import('../screens/Room.js')), { overCanvas: true, context: 'room' }],
  ['/race', L(() => import('../screens/Race.js')), { overCanvas: true, context: 'race' }],
  ['/results', L(() => import('../screens/Results.js')), { context: 'results' }],
  ['/tour', L(() => import('../screens/Tour.js')), {}],
  ['/tour/:worldId', L(() => import('../screens/TourWorld.js')), {}],
  ['/locker', L(() => import('../screens/Locker.js')), {}],
  ['/shop', L(() => import('../screens/Shop.js')), {}],
  ['/pass', L(() => import('../screens/Pass.js')), {}],
  ['/missions', L(() => import('../screens/Missions.js')), {}],
  ['/leagues', L(() => import('../screens/Leagues.js')), {}],
  ['/social', L(() => import('../screens/Social.js')), {}],
  ['/chat/:channel', L(() => import('../screens/Chat.js')), {}],
  ['/clan', L(() => import('../screens/Clan.js')), {}],
  ['/clan/:id', L(() => import('../screens/Clan.js')), {}],
  ['/inbox', L(() => import('../screens/Inbox.js')), {}],
  ['/profile', L(() => import('../screens/Profile.js')), {}],
  ['/player/:id', L(() => import('../screens/Profile.js')), {}],
  ['/settings', L(() => import('../screens/Settings.js')), {}],
  ['/support', L(() => import('../screens/Support.js')), {}],
  ['/legal/:doc', L(() => import('../screens/Legal.js')), {}],
  ['/age', L(() => import('../screens/AgeCheck.js')), {}],
  ['/parent', L(() => import('../screens/Parent.js')), {}],
];

function resolve(path: string) {
  for (const [p, C, o] of ROUTES) {
    const params = match(p, path);
    if (params) return { C, params, o };
  }
  return { C: ROUTES[0]![1], params: {}, o: ROUTES[0]![2] };
}

function Loading() {
  return (
    <div className="screen">
      <div className="screen-inner">
        <div className="screen-body">
          <Skeleton kind="card" n={3} />
        </div>
      </div>
    </div>
  );
}

export function App() {
  const app = useSession((s) => s.app);
  const stack = useNav((s) => s.stack);
  const { t } = useTranslation();
  const top = stack[stack.length - 1]!;
  const { C, params, o } = resolve(top.path);

  // Browser Back: steps back in our stack; during a race it is blocked (Leave is a dialog).
  useEffect(() => {
    const onPop = () => {
      const nav = useNav.getState();
      if (nav.blocked === 'race') {
        history.pushState({ depth: nav.stack.length }, '', location.href);
        window.dispatchEvent(new CustomEvent('iw:leaveAsk'));
        return;
      }
      if (useUi.getState().dialogs.length) {
        const d = useUi.getState().dialogs.at(-1)!;
        if (!d.destructive) useUi.getState().close(d.id);
        history.pushState({ depth: nav.stack.length }, '', location.href);
        return;
      }
      nav.back();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // The canvas shows through only on screens that sit over the 3D world.
  useEffect(() => {
    // Every menu screen sits over the live 3D menu scene (blurred behind panels); the low preset skips it to save battery.
    const menuLike = !o.context || o.context === 'home' || o.context === 'menu';
    world.setCovered(!o.overCanvas && !(menuLike && world.preset() !== 'low'));
    usePopups.getState().setContext(o.context ?? 'menu');
    if (menuLike && !useRace.getState().room) showMenu(useSession.getState().me?.loadout);
    document.documentElement.classList.toggle('menu-3d', menuLike && world.preset() !== 'low');
  }, [top.path, o.overCanvas, o.context]);

  // Party: when the leader queues, every member is given a seat in the same room.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ mode: 'quick' | 'ranked' | 'event' }>).detail;
      void import('../screens/play.js').then((p) => p.startRoom(() => import('../net/game.js').then((g) => g.game.partyTicket()), d.mode));
    };
    const cfg = () => void import('../net/query.js').then((q) => q.queryClient.invalidateQueries());
    window.addEventListener('iw:partyqueue', on);
    window.addEventListener('iw:config', cfg);
    return () => {
      window.removeEventListener('iw:partyqueue', on);
      window.removeEventListener('iw:config', cfg);
    };
  }, []);

  // Errors the API reports for the whole app (sanctions, session replaced, maintenance, outdated).
  useEffect(
    () =>
      onApiError((code) => {
        const s = useSession.getState();
        if (code === 'CLIENT_OUTDATED') s.set({ app: 'update' });
        else if (code === 'SESSION_REPLACED') s.set({ app: 'replaced' });
        else if (code === 'MAINTENANCE') s.set({ app: 'maintenance' });
        else if (code === 'BANNED') void bootApp().catch(() => undefined);
        else if (code === 'REGION_BLOCKED') s.set({ app: 'region' });
      }),
    [],
  );

  if (app === 'signin') {
    const resume = () => {
      history.replaceState(null, '', '/');
      return bootAndEnter();
    };
    // A confirmation link opened on a device that already has a session continues that session instead of starting a new guest.
    return <SignIn onDone={() => void bootAndEnter().catch(() => undefined)} onGuest={() => void (getToken() ? resume() : startGuest())} />;
  }
  if (app !== 'ready' && app !== 'loading') return <SystemScreen state={app} />;
  if (app === 'loading') return <SystemScreen state="loading" />;

  // A player under 18, or one whose age is unknown, answers the age check before playing online.
  const me = useSession.getState().me;
  const needsAge = me && me.ageBand === 'unknown' && top.path !== '/legal/:doc' && !top.path.startsWith('/legal') && top.path !== '/parent';
  const view = needsAge ? resolve('/age') : { C, params, o };
  const V = view.C;
  const menuLike = !o.context || o.context === 'home' || o.context === 'menu';
  return (
    <>
      {menuLike && !needsAge && <DesktopHeader />}
      <main className={`${o.overCanvas ? 'over' : ''}${menuLike ? ' menu' : ''}`} aria-label={t('app.name', 'Inkwheel')}>
        <Suspense fallback={<Loading />}>
          <V key={top.path} params={{ ...view.params, ...top.query }} />
        </Suspense>
      </main>
      <PopupHost />
      <DialogHost />
      <ToastHost />
    </>
  );
}
