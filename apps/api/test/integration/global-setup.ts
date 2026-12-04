import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Client } from 'pg';

/** Migrates and seeds this run's fresh database; drops it when the run ends. */
export default function setup() {
  const cwd = resolve(__dirname, '../..');
  execSync('pnpm exec prisma migrate deploy', { cwd, env: process.env, stdio: 'inherit' });
  execSync('pnpm exec tsx prisma/seed.ts', { cwd, env: process.env, stdio: 'inherit' });

  return async function teardown() {
    const runDb = process.env.INTEGRATION_RUN_DATABASE ?? '';
    // Only ever drop the per-run database this config created.
    if (!/^yetari_it\d+$/.test(runDb)) return;
    const admin = new Client({ connectionString: process.env.INTEGRATION_ADMIN_DATABASE_URL });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${runDb}" WITH (FORCE)`);
    await admin.end();
  };
}
