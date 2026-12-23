import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The admin panel is served by the admin service under /admin/ (private network only).
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: { port: 5174, proxy: { '/admin/api': { target: process.env.DEV_ADMIN ?? 'http://localhost:8090' } } },
  build: { target: 'es2022', sourcemap: false },
});
