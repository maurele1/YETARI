import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bootApp } from './support/app';
import { customerSession, staffSession } from './support/auth';

/** Live updates check the session at connection and every subscription (§2A.2), and drop revoked sessions. */
describe('Live updates (Socket.IO) authorisation', () => {
  let app: INestApplication;
  let url: string;
  const open: Socket[] = [];

  beforeAll(async () => {
    app = await bootApp();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}/live`;
  });

  afterEach(() => {
    for (const s of open.splice(0)) s.close();
  });

  afterAll(async () => {
    await app.close();
  });

  function connect(token?: string): Socket {
    const s = io(url, { transports: ['websocket'], auth: token ? { token } : {}, reconnection: false, forceNew: true });
    open.push(s);
    return s;
  }

  function ready(s: Socket): Promise<void> {
    return new Promise((resolve, reject) => {
      s.once('ready', () => resolve());
      s.once('auth_error', (e: { code: string }) => reject(new Error(e.code)));
      s.once('connect_error', reject);
    });
  }

  const subscribe = (s: Socket, channel: string) => s.timeout(5000).emitWithAck('subscribe', { channel }) as Promise<{ ok: boolean; code?: string }>;

  it('refuses connections without a valid session', async () => {
    await expect(ready(connect())).rejects.toThrow('UNAUTHENTICATED');
    await expect(ready(connect('not-a-token'))).rejects.toThrow('SESSION_EXPIRED');
  });

  it('a customer may follow only their own channel', async () => {
    const a = await customerSession(app);
    const b = await customerSession(app);
    const s = connect(a.token);
    await ready(s);
    expect(await subscribe(s, `user:${a.userId}`)).toEqual({ ok: true });
    expect(await subscribe(s, `user:${b.userId}`)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await subscribe(s, 'admin:team')).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await subscribe(s, 'admin:rules:CM')).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await subscribe(s, 'anything')).toEqual({ ok: false, code: 'FORBIDDEN' });
  });

  it('staff channels follow permission and scope', async () => {
    const staff = await staffSession(app, { permissions: ['rules.VIEW'], scopeType: 'COUNTRY', scopeId: 'CM' });
    const s = connect(staff.token);
    await ready(s);
    expect(await subscribe(s, 'admin:rules:CM')).toEqual({ ok: true });
    expect(await subscribe(s, 'admin:rules:SN')).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await subscribe(s, 'admin:team')).toEqual({ ok: false, code: 'FORBIDDEN' });
  });

  it('“log out everywhere” disconnects open sockets at once', async () => {
    const a = await customerSession(app);
    const s = connect(a.token);
    await ready(s);
    const revoked = new Promise<void>((resolve) => s.once('session_revoked', () => resolve()));
    const closed = new Promise<void>((resolve) => s.once('disconnect', () => resolve()));
    await request(app.getHttpServer()).post('/v1/auth/logout-all').set(a.auth).expect(200);
    await revoked;
    await closed;
    await expect(ready(connect(a.token))).rejects.toThrow('SESSION_EXPIRED');
  });
});
