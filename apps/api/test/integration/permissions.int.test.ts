import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, staffSession } from './support/auth';

const CODE = 'XP';
const OTHER = 'XQ';
const KEY = 'security.otp.expiry';

/** Each role reaches only what it is allowed to, and only inside its scope (§2A.2, §10.1, §16.40). */
describe('Server-side permissions on a real database', () => {
  let app: INestApplication;
  let t: { code: string; cityId: string; zoneId: string };
  let o: { code: string; cityId: string; zoneId: string };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await bootApp();
    t = await createTestCountry(app, CODE);
    o = await createTestCountry(app, OTHER);
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE);
    await removeTestCountry(app, OTHER);
    await app.close();
  });

  it('refuses anonymous callers on every admin area and serves public endpoints', async () => {
    for (const path of ['/v1/admin/rules/registry', '/v1/admin/modules', '/v1/admin/team/members', '/v1/admin/geo/countries', '/v1/me']) {
      const r = await http().get(path);
      expect(r.status, path).toBe(401);
    }
    await http().get('/health').expect(200);
    await http().get('/v1/config/switches?country=CM').expect(200);
    await http().get('/v1/legal/current').expect(200);
  });

  it('a customer cannot reach admin endpoints', async () => {
    const c = await customerSession(app);
    for (const path of ['/v1/admin/rules/registry', '/v1/admin/modules', '/v1/admin/team/members', '/v1/admin/team/access-review']) {
      const r = await http().get(path).set(c.auth);
      expect(r.status, path).toBe(403);
      expect(r.body.code).toBe('FORBIDDEN');
    }
  });

  it('staff without a permission get 403 with the missing permission', async () => {
    const s = await staffSession(app, { permissions: ['orders.VIEW'] });
    const r = await http().get('/v1/admin/rules/registry').set(s.auth).expect(403);
    expect(r.body).toMatchObject({ code: 'FORBIDDEN', permission: 'rules.VIEW' });
    await http().get('/v1/admin/team/members').set(s.auth).expect(403);
  });

  it('a country grant covers that country and its cities, never another country or platform-wide values', async () => {
    const s = await staffSession(app, { permissions: ['rules.VIEW'], scopeType: 'COUNTRY', scopeId: CODE });
    await http().get(`/v1/admin/rules/${KEY}?country=${CODE}`).set(s.auth).expect(200);
    await http().get(`/v1/admin/rules/${KEY}?country=${CODE}&city=${t.cityId}`).set(s.auth).expect(200);
    const other = await http().get(`/v1/admin/rules/${KEY}?country=${OTHER}`).set(s.auth).expect(403);
    expect(other.body.code).toBe('OUT_OF_SCOPE');
    expect((await http().get(`/v1/admin/rules/${KEY}`).set(s.auth).expect(403)).body.code).toBe('OUT_OF_SCOPE');
  });

  it('a city grant covers only that city', async () => {
    const s = await staffSession(app, { permissions: ['rules.VIEW'], scopeType: 'CITY', scopeId: t.cityId });
    await http().get(`/v1/admin/rules/${KEY}?country=${CODE}&city=${t.cityId}`).set(s.auth).expect(200);
    expect((await http().get(`/v1/admin/rules/${KEY}?country=${CODE}`).set(s.auth).expect(403)).body.code).toBe('OUT_OF_SCOPE');
    expect((await http().get(`/v1/admin/rules/${KEY}?country=${OTHER}&city=${o.cityId}`).set(s.auth).expect(403)).body.code).toBe('OUT_OF_SCOPE');
  });

  it('viewing does not allow changing, and a change in another scope is refused', async () => {
    const viewer = await staffSession(app, { position: 'analyst', scopeType: 'COUNTRY', scopeId: CODE });
    const change = (who: { auth: Record<string, string> }, scopeId: string) =>
      http().post(`/v1/admin/rules/${KEY}/changes`).set(who.auth).send({ scopeLevel: 'COUNTRY', scopeId, value: 600, reason: 'permission test' });
    expect((await change(viewer, CODE).expect(403)).body.code).toBe('FORBIDDEN');
    const editor = await staffSession(app, { permissions: ['rules.VIEW', 'security.EDIT'], scopeType: 'COUNTRY', scopeId: CODE });
    expect((await change(editor, OTHER).expect(403)).body.code).toBe('OUT_OF_SCOPE');
    const ok = await change(editor, CODE);
    expect([200, 201]).toContain(ok.status);
    // The person who proposed a change cannot approve it, and approving needs the APPROVE permission.
    const id = ok.body.id ?? ok.body.change?.id;
    expect(id).toBeTruthy();
    expect((await http().post(`/v1/admin/rules/changes/${id}/approve`).set(editor.auth).send({ reason: 'self' })).status).toBe(403);
  });

  it('module switches follow the same scope rules', async () => {
    const s = await staffSession(app, { permissions: ['switches.VIEW', 'switches.EDIT'], scopeType: 'COUNTRY', scopeId: CODE });
    const other = await http().post('/v1/admin/modules/parcels').set(s.auth).send({ scopeLevel: 'COUNTRY', scopeId: OTHER, state: 'OFF', reason: 'scope test' });
    expect(other.status).toBe(403);
    expect(other.body.code).toBe('OUT_OF_SCOPE');
  });
});
