import { describe, expect, it } from 'vitest';
import { loadServerEnv } from '../src';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/yetari',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadServerEnv', () => {
  it('applies defaults for development', () => {
    const env = loadServerEnv(base);
    expect(env.APP_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.CORS_ORIGINS).toEqual([]);
  });
  it('fails without DATABASE_URL', () => {
    expect(() => loadServerEnv({ REDIS_URL: base.REDIS_URL })).toThrow(/DATABASE_URL/);
  });
  it('refuses production APP_ENV with a non-production NODE_ENV', () => {
    expect(() =>
      loadServerEnv({ ...base, APP_ENV: 'production', NODE_ENV: 'development' }),
    ).toThrow();
  });
  it('splits CORS origins', () => {
    expect(loadServerEnv({ ...base, CORS_ORIGINS: 'http://a, http://b' }).CORS_ORIGINS).toEqual([
      'http://a',
      'http://b',
    ]);
  });
});
