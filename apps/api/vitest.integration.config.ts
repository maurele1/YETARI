import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Runs against a REAL PostgreSQL 16 + PostGIS and Redis (CLAUDE.md §11.1) — never mocks.
// History and audit tables are append-only, so every run gets its own brand-new
// database (created here, migrated and seeded in global-setup, dropped at the end).
const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
process.env.AUTH_SECRET ??= 'integration-test-secret-0123456789abcdef0123';
process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
process.env.APP_ENV = 'development';

export default defineConfig(async () => {
  const base = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? '');
  const runDb = `yetari_it${Date.now()}`;
  const admin = new Client({ connectionString: base.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${runDb}"`);
  await admin.end();
  const runUrl = new URL(base);
  runUrl.pathname = `/${runDb}`;
  process.env.INTEGRATION_ADMIN_DATABASE_URL = base.toString();
  process.env.INTEGRATION_RUN_DATABASE = runDb;
  process.env.DATABASE_URL = runUrl.toString();
  // Jobs of this run stay apart from other runs; the safety-net sweep would race the tests' own timing.
  process.env.QUEUE_PREFIX = `yetari-${runDb}`;
  process.env.DISPATCH_SWEEP_SECONDS = '0';
  process.env.EXCEPTIONS_SWEEP_SECONDS = '0';

  return {
    plugins: [swc.vite({ module: { type: 'es6' } })],
    test: {
      include: ['test/integration/**/*.int.test.ts'],
      globalSetup: ['test/integration/global-setup.ts'],
      testTimeout: 60_000,
      hookTimeout: 60_000,
      fileParallelism: false,
    },
  };
});
