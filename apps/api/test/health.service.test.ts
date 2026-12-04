import { describe, expect, it } from 'vitest';
import { HealthService } from '../src/health/health.service';
import type { DatabaseService } from '../src/infra/database.service';
import type { RedisService } from '../src/infra/redis.service';
import type { ServerEnv } from '@yetari/config';

const env = { APP_ENV: 'development' } as ServerEnv;
const db = (up: boolean, gis: boolean) =>
  ({
    ping: async () => up,
    postgisVersion: async () => (gis ? '3.5' : null),
  }) as unknown as DatabaseService;
const redis = (up: boolean) => ({ ping: async () => up }) as unknown as RedisService;

describe('HealthService', () => {
  it('is ok when every dependency is up', async () => {
    const r = await new HealthService(env, db(true, true), redis(true)).check();
    expect(r.status).toBe('ok');
    expect(r.checks).toEqual({ database: 'up', postgis: 'up', redis: 'up' });
    expect(r.service).toBe('yetari-api');
  });
  it('is degraded when Redis is down', async () => {
    const r = await new HealthService(env, db(true, true), redis(false)).check();
    expect(r.status).toBe('degraded');
    expect(r.checks.redis).toBe('down');
  });
  it('is degraded when PostGIS is missing', async () => {
    const r = await new HealthService(env, db(true, false), redis(true)).check();
    expect(r.status).toBe('degraded');
    expect(r.checks.postgis).toBe('down');
  });
});
