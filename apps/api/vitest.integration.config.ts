import swc from 'unplugin-swc';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Local runs read the repo-root .env; CI sets DATABASE_URL / REDIS_URL directly.
const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Runs against a REAL PostgreSQL 16 + PostGIS and Redis (CLAUDE.md §11.1) — never mocks.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/integration/**/*.int.test.ts'],
    testTimeout: 20_000,
    fileParallelism: false,
  },
});
