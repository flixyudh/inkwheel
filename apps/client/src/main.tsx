import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/700.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/jetbrains-mono/500.css';
import 'material-symbols/outlined.css';
import './ui/tokens.css';
import './ui/app.css';
import './i18n/index.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './app/App.js';
import { bootApp } from './app/boot.js';
import { queryClient } from './net/query.js';
import { world } from './game/engine.js';
import { useDevice, useSession } from './stores/session.js';
import { useNav, parse } from './stores/nav.js';
import { music, sfx, unlockAudio } from './audio/sound.js';

const canvas = document.getElementById('world') as HTMLCanvasElement;
try {
  world.init(canvas);
} catch {
  // No WebGL: the menus still work; races need WebGL and say so.
  document.documentElement.classList.add('no-webgl');
}
document.documentElement.classList.toggle('reduce-motion', useDevice.getState().reduceMotion);
// Audio starts on the first tap (browser rule); menu music begins then.
window.addEventListener('pointerdown', () => {
  unlockAudio();
  if (!started) {
    started = true;
    music('menu');
  }
}, { passive: true });
let started = false;
// Every button and tappable card ticks; a back or close button uses the softer tone.
document.addEventListener('click', (e) => {
  const b = (e.target as Element | null)?.closest('button:not(:disabled), a.btn');
  if (b && (b.classList.contains('btn') || b.classList.contains('card'))) sfx('tap');
}, true);
window.addEventListener('online', () => useSession.getState().set({ online: true }));
window.addEventListener('offline', () => useSession.getState().set({ online: false }));

// Deep links: the parent page and legal pages open straight away; other paths start at Home.
const start = parse(location.href);
if (start.path === '/parent' || start.path.startsWith('/legal/')) useNav.getState().reset(start.path);
if (start.path === '/parent') useNav.setState({ stack: [{ path: '/parent', params: {}, query: start.query }] });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

if (start.path === '/parent') {
  // The parent permission page needs no player session.
  useSession.getState().set({ app: 'ready' });
} else {
  void (async () => {
    for (let i = 0; ; i++) {
      try {
        await bootApp();
        if (useSession.getState().app === 'loading') useSession.getState().set({ app: 'ready' });
        void world.benchmark();
        return;
      } catch {
        await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** i)));
      }
    }
  })();
}
