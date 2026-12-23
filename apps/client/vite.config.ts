import react from '@vitejs/plugin-react';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const TRACKS = fileURLToPath(new URL('../../packages/catalog/data/tracks/', import.meta.url));

/** Serves and ships the 60 track data files at /tracks/<id>.json (the server reads the same files). */
function tracks(): Plugin {
  return {
    name: 'inkwheel-tracks',
    configureServer(server) {
      server.middlewares.use('/tracks/', (req, res, next) => {
        const id = (req.url ?? '').replace(/^\//, '').replace(/\?.*$/, '');
        if (!/^w\d{2}t[1-5]\.json$/.test(id)) return next();
        res.setHeader('content-type', 'application/json');
        res.end(readFileSync(TRACKS + id));
      });
    },
    writeBundle(opts) {
      const out = `${opts.dir ?? 'dist'}/tracks`;
      if (!existsSync(out)) mkdirSync(out, { recursive: true });
      for (const f of readdirSync(TRACKS)) if (f.endsWith('.json')) cpSync(TRACKS + f, `${out}/${f}`);
    },
  };
}

// In development the API, race server and chat server run on their own ports; in production Caddy
// serves them on the same origin under /v1, /game and /rt.
const API = process.env.DEV_API ?? 'http://localhost:8080';
const GAME = process.env.DEV_GAME ?? 'http://localhost:2567';
const RT = process.env.DEV_RT ?? 'http://localhost:8081';

export default defineConfig({
  plugins: [react(), tracks()],
  server: {
    port: 5173,
    proxy: {
      '/v1': { target: API, changeOrigin: false },
      '/game': { target: GAME, ws: true, rewrite: (p) => p.replace(/^\/game/, '') },
      '/rt': { target: RT, ws: true, rewrite: (p) => p.replace(/^\/rt/, '') },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@babylonjs')) return 'babylon';
          if (id.includes('rapier')) return 'physics';
          if (id.includes('react') || id.includes('zustand') || id.includes('@tanstack') || id.includes('i18next')) return 'ui';
          return undefined;
        },
      },
    },
  },
});
