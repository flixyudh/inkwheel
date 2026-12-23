import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { setupFiles: ['./test/setup.ts'], testTimeout: 120000, hookTimeout: 60000, fileParallelism: false } });
