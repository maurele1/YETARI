import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RulesService } from '../../src/rules/rules.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, staffSession, type TestPerson } from './support/auth';

const CODE = 'XR';
const A = { id: 'tester-a' };
const B = { id: 'tester-b' };

describe('Rules center on a real database (§16.39)', () => {
  let app: INestApplication;
  let rules: RulesService;
  let prisma: PrismaService;
  let t: { code: string; cityId: string; zoneId: string };

  beforeAll(async () => {
    app = await bootApp();
    rules = app.get(RulesService);
    prisma = app.get(PrismaService);
    t = await createTestCountry(app, CODE);
  });
  afterAll(async () => {
    await removeTestCountry(app, CODE);
    await app.close();
  });

  const key = 'orders.merchantAcceptanceTimeout';
  const value = async (ctx: object, at?: Date) => (await rules.get(key, ctx, at)).value;

  it('falls back to the registry default', async () => {
    const r = await rules.get(key, { countryCode: CODE });
    expect(r).toMatchObject({ value: 300, source: { kind: 'default' } });
  });

  it('most specific scope wins: zone > city > country > default', async () => {
    await rules.change({ key, scopeLevel: 'COUNTRY', scopeId: CODE, value: 400, reason: 'country test' }, A);
    await rules.change({ key, scopeLevel: 'CITY', scopeId: t.cityId, value: 500, reason: 'city test' }, A);
    await rules.change({ key, scopeLevel: 'ZONE', scopeId: t.zoneId, value: 600, reason: 'zone test' }, A);
    expect(await value({ countryCode: CODE })).toBe(400);
    expect(await value({ cityId: t.cityId })).toBe(500);
    expect(await value({ zoneId: t.zoneId })).toBe(600);
    const src = (await rules.get(key, { zoneId: t.zoneId })).source;
    expect(src).toMatchObject({ kind: 'override', level: 'ZONE', version: 1 });
  });

  it('clearing an override (null) falls back to the parent scope', async () => {
    await rules.change({ key, scopeLevel: 'ZONE', scopeId: t.zoneId, value: null, reason: 'clear zone' }, A);
    expect(await value({ zoneId: t.zoneId })).toBe(500);
  });

  it('time rules apply only inside their window (local time Africa/Douala)', async () => {
    await rules.change(
      {
        key,
        scopeLevel: 'CITY',
        scopeId: t.cityId,
        value: 900,
        timeWindow: { days: [5], start: '22:00', end: '02:00' },
        reason: 'Friday nights are slower',
      },
      A,
    );
    expect(await value({ cityId: t.cityId }, new Date('2027-01-01T20:00:00Z'))).toBe(500); // Fri 21:00 local, before window
    // The window exists from now on; check a future Friday night and a future Saturday afternoon.
    expect(await value({ cityId: t.cityId }, new Date('2027-01-01T22:30:00Z'))).toBe(900); // Fri 23:30 local
    expect(await value({ cityId: t.cityId }, new Date('2027-01-02T14:00:00Z'))).toBe(500); // Sat 15:00 local
  });

  it('scheduled changes apply at their effective time', async () => {
    const future = new Date(Date.now() + 3600_000);
    await rules.change({ key, scopeLevel: 'COUNTRY', scopeId: CODE, value: 420, effectiveFrom: future, reason: 'scheduled' }, A);
    expect(await value({ countryCode: CODE })).toBe(400);
    expect(await value({ countryCode: CODE }, new Date(future.getTime() + 1000))).toBe(420);
  });

  it('blocks out-of-range values, disallowed scopes and missing reasons', async () => {
    await expect(rules.change({ key, scopeLevel: 'COUNTRY', scopeId: CODE, value: 5, reason: 'too low' }, A)).rejects.toThrow(/range/);
    await expect(
      rules.change({ key: 'money.cashRoundingStep', scopeLevel: 'CITY', scopeId: t.cityId, value: 25, reason: 'x' }, A),
    ).rejects.toThrow(/cannot be set at CITY/);
    await expect(rules.change({ key, scopeLevel: 'COUNTRY', scopeId: CODE, value: 400, reason: '  ' }, A)).rejects.toThrow(/reason/);
    await expect(rules.change({ key: 'orders.unknown', scopeLevel: 'COUNTRY', scopeId: CODE, value: 1, reason: 'x' }, A)).rejects.toThrow(/registry/);
  });

  describe('second approval', () => {
    const money = 'money.cashRoundingStep';
    it('a pending change has no effect until a different person approves it', async () => {
      const pending = await rules.change({ key: money, scopeLevel: 'COUNTRY', scopeId: CODE, value: 25, reason: 'round to 25' }, A);
      expect(pending.status).toBe('PENDING_APPROVAL');
      expect((await rules.get(money, { countryCode: CODE })).value).toBe(0);
      await expect(rules.change({ key: money, scopeLevel: 'COUNTRY', scopeId: CODE, value: 50, reason: 'again' }, B)).rejects.toThrow(
        /waiting for approval/,
      );
      await expect(rules.approve(pending.id, A, 'self approve')).rejects.toThrow(/second, different person/);
      await rules.approve(pending.id, B, 'agreed');
      expect((await rules.get(money, { countryCode: CODE })).value).toBe(25);
      await expect(rules.approve(pending.id, B, 'twice')).rejects.toThrow(/already been decided/);
    });
    it('a rejected change never applies', async () => {
      const pending = await rules.change({ key: money, scopeLevel: 'COUNTRY', scopeId: CODE, value: 50, reason: 'round to 50' }, A);
      await rules.reject(pending.id, B, 'no');
      expect((await rules.get(money, { countryCode: CODE })).value).toBe(25);
    });
  });

  it('money rules carry the scope currency', async () => {
    const p = await rules.change(
      { key: 'money.riderCashLimit', scopeLevel: 'COUNTRY', scopeId: CODE, value: { amountMinor: '30000' }, reason: 'limit' },
      A,
    );
    await rules.approve(p.id, B, 'ok');
    expect((await rules.get('money.riderCashLimit', { cityId: t.cityId })).value).toEqual({ amountMinor: '30000', currency: 'XAF' });
  });

  it('one-click rollback restores an earlier version as a new version', async () => {
    const history = (await rules.history(key)).filter((h) => h.scopeLevel === 'COUNTRY' && h.scopeId === CODE && h.windowKey === '');
    const v1 = history.find((h) => h.version === 1)!;
    await rules.change({ key, scopeLevel: 'COUNTRY', scopeId: CODE, value: 450, reason: 'try 450' }, A);
    const restored = await rules.rollback(v1.id, B, 'back to 400');
    expect(restored.rollbackOfId).toBe(v1.id);
    expect(restored.version).toBeGreaterThan(v1.version);
    expect(await value({ countryCode: CODE })).toBe(400);
  });

  it('audits every change with actor, before/after and reason (§16.11)', async () => {
    const entries = await prisma.adminAuditLog.findMany({
      where: { targetType: 'rule', targetId: { startsWith: `${key}|COUNTRY|${CODE}|` } },
      orderBy: { createdAt: 'asc' },
    });
    expect(entries.map((e) => e.action)).toEqual(expect.arrayContaining(['rule.changed', 'rule.rolled_back']));
    expect(entries.every((e) => e.reason.length > 0 && e.actorId.startsWith('tester-'))).toBe(true);
    const approvals = await prisma.adminAuditLog.count({ where: { action: 'rule.change_approved', actorId: B.id } });
    expect(approvals).toBeGreaterThanOrEqual(2);
  });

  it('the database refuses edits and deletes of history and audit (append-only)', async () => {
    const approved = await prisma.ruleChange.findFirstOrThrow({ where: { key, scopeId: CODE, status: 'APPROVED' } });
    await expect(prisma.$executeRaw`UPDATE "RuleChange" SET "value" = '1' WHERE "id" = ${approved.id}::uuid`).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRaw`DELETE FROM "RuleChange" WHERE "id" = ${approved.id}::uuid`).rejects.toThrow(/append-only/);
    const entry = await prisma.adminAuditLog.findFirstOrThrow({});
    await expect(prisma.$executeRaw`UPDATE "AdminAuditLog" SET "reason" = 'x' WHERE "id" = ${entry.id}::uuid`).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRaw`DELETE FROM "AdminAuditLog" WHERE "id" = ${entry.id}::uuid`).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRaw`TRUNCATE "AdminAuditLog"`).rejects.toThrow(/append-only/);
  });

  describe('admin HTTP API', () => {
    let owner: TestPerson;
    const auth = (r: request.Test) => r.set(owner.auth);
    beforeAll(async () => {
      owner = await staffSession(app, { position: 'owner' });
    });

    it('refuses requests without a staff session', async () => {
      await request(app.getHttpServer()).get('/v1/admin/rules/registry').expect(401);
      await request(app.getHttpServer()).get('/v1/admin/rules/registry').set('authorization', 'Bearer wrong').expect(401);
      const customer = await customerSession(app);
      const res = await request(app.getHttpServer()).get('/v1/admin/rules/registry').set(customer.auth).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('serves the registry and rule details', async () => {
      const reg = await auth(request(app.getHttpServer()).get('/v1/admin/rules/registry')).expect(200);
      expect(reg.body.rules.length).toBeGreaterThan(80);
      const detail = await auth(request(app.getHttpServer()).get(`/v1/admin/rules/${key}?country=${CODE}`)).expect(200);
      expect(detail.body.resolved.value).toBe(400);
      expect(detail.body.history.length).toBeGreaterThan(0);
      expect(detail.body.audit.length).toBeGreaterThan(0);
    });

    it('validates changes with 400 and returns 404 for unknown rules', async () => {
      await auth(request(app.getHttpServer()).post(`/v1/admin/rules/${key}/changes`))
        .send({ scopeLevel: 'COUNTRY', scopeId: CODE, value: 1, reason: 'bad' })
        .expect(400);
      await auth(request(app.getHttpServer()).get('/v1/admin/rules/not.a.rule')).expect(404);
    });
  });
});
