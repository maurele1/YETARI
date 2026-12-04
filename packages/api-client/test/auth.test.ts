import { describe, expect, it, vi } from 'vitest';
import { AuthError, createAuthClient, type KeyValueStore } from '../src/auth';

function memoryStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    get: async (k) => data[k] ?? null,
    set: async (k, v) => {
      data[k] = v;
    },
    remove: async (k) => {
      delete data[k];
    },
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tokens = (n: number) => ({ sessionId: 's', accessToken: `a${n}`, accessExpiresAt: '', refreshToken: `r${n}`, refreshExpiresAt: '' });

describe('auth client', () => {
  it('stores tokens after a code sign-in and sends the app and a stable device id', async () => {
    const store = memoryStore();
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
      return json(200, { status: 'SIGNED_IN', ...tokens(1), user: { id: 'u' } });
    });
    const c = createAuthClient({ baseUrl: 'http://api/', app: 'customer', store, fetchImpl: fetchImpl as unknown as typeof fetch, randomId: () => 'x' });
    await c.verifyCode({ challengeId: 'c', code: '123456', identifier: '+237600000000', language: 'fr' });
    await c.verifyCode({ challengeId: 'c', code: '123456', identifier: '+237600000000', language: 'fr' });
    expect(store.data['yetari.access']).toBe('a1');
    expect(store.data['yetari.refresh']).toBe('r1');
    expect(calls[0]!.url).toBe('http://api/v1/auth/otp/verify');
    expect(calls[0]!.body).toMatchObject({ app: 'customer', deviceId: 'device-x' });
    expect(calls[1]!.body.deviceId).toBe('device-x');
    expect(await c.isSignedIn()).toBe(true);
  });

  it('refreshes once on 401, retries, and keeps the rotated tokens', async () => {
    const store = memoryStore({ 'yetari.access': 'old', 'yetari.refresh': 'r0' });
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).authorization;
      if (url.endsWith('/v1/auth/refresh')) return json(200, tokens(2));
      return auth === 'Bearer a2' ? json(200, { user: { id: 'u' } }) : json(401, { code: 'SESSION_EXPIRED' });
    });
    const c = createAuthClient({ baseUrl: 'http://api', app: 'customer', store, fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(c.me()).resolves.toMatchObject({ user: { id: 'u' } });
    expect(store.data['yetari.refresh']).toBe('r2');
  });

  it('signs out when the refresh token is refused', async () => {
    const store = memoryStore({ 'yetari.access': 'old', 'yetari.refresh': 'r0' });
    const onSignedOut = vi.fn();
    const fetchImpl = vi.fn(async () => json(401, { code: 'SESSION_EXPIRED' }));
    const c = createAuthClient({ baseUrl: 'http://api', app: 'rider', store, fetchImpl: fetchImpl as unknown as typeof fetch, onSignedOut });
    await expect(c.me()).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(onSignedOut).toHaveBeenCalledOnce();
    expect(await c.isSignedIn()).toBe(false);
  });

  it('turns API refusals and network failures into error codes', async () => {
    const c1 = createAuthClient({ baseUrl: 'http://api', app: 'customer', store: memoryStore(), fetchImpl: (async () => json(429, { code: 'OTP_COOLDOWN', retryAfterSeconds: 30 })) as unknown as typeof fetch });
    const e = await c1.requestCode({ channel: 'SMS', identifier: '6', country: 'CM', language: 'fr' }).catch((x) => x);
    expect(e).toBeInstanceOf(AuthError);
    expect(e).toMatchObject({ status: 429, code: 'OTP_COOLDOWN', details: { retryAfterSeconds: 30 } });
    const c2 = createAuthClient({ baseUrl: 'http://api', app: 'customer', store: memoryStore(), fetchImpl: (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch });
    await expect(c2.methods('CM')).rejects.toMatchObject({ code: 'network' });
  });

  it('offers PIN sign-in only on a device trusted earlier', async () => {
    const store = memoryStore();
    const c = createAuthClient({ baseUrl: 'http://api', app: 'customer', store, fetchImpl: (async () => json(200, { status: 'SIGNED_IN', ...tokens(1), deviceSecret: 'ds' })) as unknown as typeof fetch });
    expect(await c.pinAvailable()).toBe(false);
    await c.verifyCode({ challengeId: 'c', code: '1', identifier: '+237600000000', language: 'fr', trustDevice: true });
    expect(await c.pinAvailable()).toBe(true);
  });
});
