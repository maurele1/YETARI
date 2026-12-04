import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CryptoService } from '../../src/auth/crypto';
import { SessionService } from '../../src/auth/session.service';
import { MockOutbox } from '../../src/messaging/mock-outbox';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TeamService } from '../../src/team/team.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { currentLegal, customerSession, deviceId, ip, lastCode, phone, staffSession, type TestPerson } from './support/auth';

const CODE = 'XT';
const OTHER = 'XU';

/** Team access (§16.25, §16.40): invites, scopes, separation of duties, suspension, end dates, last Owner. */
describe('Team access on a real database', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: TestPerson;
  let t: { code: string; cityId: string; zoneId: string };
  const roleId: Record<string, string> = {};
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await bootApp();
    prisma = app.get(PrismaService);
    t = await createTestCountry(app, CODE);
    await createTestCountry(app, OTHER);
    for (const r of await prisma.staffRole.findMany()) roleId[r.key] = r.id;
    owner = await staffSession(app, { position: 'owner', name: 'Owner A' });
    // Only this test's Owner counts as an Owner from here on.
    await prisma.membership.updateMany({
      where: { staffRoleId: roleId.owner, status: 'ACTIVE', userId: { not: owner.userId } },
      data: { status: 'REMOVED' },
    });
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE);
    await removeTestCountry(app, OTHER);
    await app.close();
  });

  const reason = 'test reason';

  async function acceptInvite(p: string) {
    const link = app.get(MockOutbox).lastLink(p)!;
    expect(link).toBeTruthy();
    const token = decodeURIComponent(link.split('/').pop()!);
    const d = await http().get(`/v1/team-invites/${token}`).expect(200);
    expect(d.body.displayName).toBeTruthy();
    const start = await http().post(`/v1/team-invites/${token}/start`).set('x-forwarded-for', ip()).expect(200);
    const v = await http().post(`/v1/team-invites/${token}/verify`).send({ challengeId: start.body.challengeId, code: lastCode(app, p) }).expect(200);
    expect(v.body.totpSecret).toBeTruthy();
    const totpCode = app.get(CryptoService).totpCode(v.body.totpSecret);
    const missingTerms = await http()
      .post(`/v1/team-invites/${token}/activate`)
      .send({ enrollmentToken: v.body.enrollmentToken, totpCode, acceptedLegal: [], deviceId: deviceId() })
      .expect(409);
    expect(missingTerms.body.code).toBe('TERMS_ACCEPTANCE_REQUIRED');
    const ok = await http()
      .post(`/v1/team-invites/${token}/activate`)
      .send({ enrollmentToken: v.body.enrollmentToken, totpCode, acceptedLegal: await currentLegal(app, true), deviceId: deviceId() })
      .expect(200);
    // The link works once.
    await http().get(`/v1/team-invites/${token}`).expect(400);
    return { token, auth: { authorization: `Bearer ${ok.body.accessToken}` }, sessionId: ok.body.sessionId as string };
  }

  it('invites a dispatcher for one city: code, authenticator and confidentiality terms, then access in that city only', async () => {
    const p = phone();
    const inv = await http()
      .post('/v1/admin/team/invites')
      .set(owner.auth)
      .send({ displayName: 'Dispatch Person', phone: p, grants: [{ staffRoleId: roleId.dispatcher, scopeType: 'CITY', scopeId: t.cityId }], reason })
      .expect(201);
    expect(inv.body.status).toBe('SENT');
    const member = await acceptInvite(p);
    const me = await http().get('/v1/me').set(member.auth).expect(200);
    expect(me.body.staff).toEqual([{ position: 'dispatcher', scopeType: 'CITY', scopeId: t.cityId }]);
    expect(me.body.permissions).toContain('dispatch.EDIT');
    expect(me.body.permissions).not.toContain('team.VIEW');
    await http().get('/v1/admin/team/members').set(member.auth).expect(403);
    const actions = (await prisma.adminAuditLog.findMany({ where: { targetId: inv.body.id } })).map((a) => a.action);
    expect(actions).toContain('team.invite');
    const user = await prisma.user.findUniqueOrThrow({ where: { phoneE164: p } });
    expect(await prisma.adminAuditLog.count({ where: { action: 'team.invite.accept', targetId: user.id } })).toBe(1);
    expect(user.totpSecretEnc).not.toBeNull();
    expect(user.totpSecretEnc).toMatch(/^v1\./); // encrypted at rest
  });

  it('nobody can hand out more than they hold, or outside their scope', async () => {
    const cm = await staffSession(app, { permissions: ['team.VIEW', 'team.EDIT', 'orders.VIEW'], scopeType: 'COUNTRY', scopeId: CODE });
    const invite = (grants: unknown[]) => http().post('/v1/admin/team/invites').set(cm.auth).send({ displayName: 'Someone', phone: phone(), grants, reason });
    const more = await invite([{ staffRoleId: roleId.dispatcher, scopeType: 'COUNTRY', scopeId: CODE }]).expect(403);
    expect(more.body.code).toBe('FORBIDDEN');
    const outside = await invite([{ staffRoleId: roleId.dispatcher, scopeType: 'COUNTRY', scopeId: OTHER }]).expect(403);
    expect(outside.body.code).toBe('OUT_OF_SCOPE');
    const platform = await invite([{ staffRoleId: roleId.analyst, scopeType: 'PLATFORM', scopeId: '*' }]).expect(403);
    expect(platform.body.code).toBe('OUT_OF_SCOPE');
    const ownerGrant = await invite([{ staffRoleId: roleId.owner, scopeType: 'COUNTRY', scopeId: CODE }]).expect(400);
    expect(ownerGrant.body.code).toBe('VALIDATION');
  });

  it('only an Owner can grant sensitive positions; with two Owners the other one must confirm', async () => {
    const manager = await staffSession(app, { position: 'countryManager', scopeType: 'COUNTRY', scopeId: CODE });
    const finance = [{ staffRoleId: roleId.finance, scopeType: 'COUNTRY', scopeId: CODE }];
    const refused = await http().post('/v1/admin/team/invites').set(manager.auth).send({ displayName: 'Fin', phone: phone(), grants: finance, reason }).expect(403);
    expect(refused.body.code).toBe('OWNER_CONFIRMATION_REQUIRED');

    // Single Owner: applied directly.
    const direct = await http().post('/v1/admin/team/invites').set(owner.auth).send({ displayName: 'Fin One', phone: phone(), grants: finance, reason }).expect(201);
    expect(direct.body.status).toBe('SENT');

    // Second Owner arrives: now sensitive grants wait for the other Owner.
    const second = await staffSession(app, { position: 'owner', name: 'Owner B' });
    const p = phone();
    const pending = await http().post('/v1/admin/team/invites').set(owner.auth).send({ displayName: 'Fin Two', phone: p, grants: finance, reason }).expect(201);
    expect(pending.body.status).toBe('AWAITING_OWNER_CONFIRMATION');
    expect(app.get(MockOutbox).list(p)).toHaveLength(0);
    const self = await http().post(`/v1/admin/team/invites/${pending.body.id}/confirm`).set(owner.auth).send({ reason }).expect(403);
    expect(self.body.code).toBe('SELF_APPROVAL');
    await http().post(`/v1/admin/team/invites/${pending.body.id}/confirm`).set(manager.auth).send({ reason }).expect(403);
    const confirmed = await http().post(`/v1/admin/team/invites/${pending.body.id}/confirm`).set(second.auth).send({ reason }).expect(200);
    expect(confirmed.body.status).toBe('SENT');
    expect(app.get(MockOutbox).lastLink(p)).toBeTruthy();

    // Same for changing an existing member's access.
    const target = await staffSession(app, { position: 'analyst', scopeType: 'COUNTRY', scopeId: CODE });
    const change = await http().put(`/v1/admin/team/members/${target.userId}/access`).set(owner.auth).send({ grants: finance, reason }).expect(200);
    expect(change.body.status).toBe('PENDING_OWNER_CONFIRMATION');
    expect((await http().post(`/v1/admin/team/access-changes/${change.body.changeId}/approve`).set(owner.auth).send({ reason }).expect(403)).body.code).toBe('SELF_APPROVAL');
    await http().post(`/v1/admin/team/access-changes/${change.body.changeId}/approve`).set(second.auth).send({ reason }).expect(200);
    const me = await http().get('/v1/me').set(target.auth).expect(200);
    expect(me.body.staff.map((g: { position: string }) => g.position)).toEqual(['finance']);

    // Clean up: back to a single Owner for the next tests.
    await http().post(`/v1/admin/team/members/${second.userId}/remove`).set(owner.auth).send({ reason }).expect(200);
  });

  it('suspension and removal end every session on every device at once', async () => {
    const member = await staffSession(app, { position: 'dispatcher', scopeType: 'COUNTRY', scopeId: CODE });
    const other = await app.get(SessionService).create({ userId: member.userId, countryCode: null, app: 'admin', deviceId: deviceId(), method: 'SMS+TOTP', mfaVerified: true, ip: null, userAgent: null });
    const otherAuth = { authorization: `Bearer ${other.accessToken}` };
    await http().get('/v1/me').set(member.auth).expect(200);
    const res = await http().post(`/v1/admin/team/members/${member.userId}/suspend`).set(owner.auth).send({ reason }).expect(200);
    expect(res.body.sessionsEnded).toBe(2);
    await http().get('/v1/me').set(member.auth).expect(401);
    await http().get('/v1/me').set(otherAuth).expect(401);
    const list = await http().get('/v1/admin/team/members').set(owner.auth).expect(200);
    expect(list.body.find((m: { userId: string }) => m.userId === member.userId).status).toBe('SUSPENDED');
    await http().post(`/v1/admin/team/members/${member.userId}/reactivate`).set(owner.auth).send({ reason }).expect(200);
    await http().post(`/v1/admin/team/members/${member.userId}/remove`).set(owner.auth).send({ reason }).expect(200);
    await http().get(`/v1/admin/team/members/${member.userId}`).set(owner.auth).expect(404);
    const actions = (await prisma.adminAuditLog.findMany({ where: { targetId: member.userId }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['team.member.suspend', 'team.member.reactivate', 'team.member.remove']);
  });

  it('access with an end date stops on time', async () => {
    const member = await staffSession(app, { position: 'analyst', scopeType: 'COUNTRY', scopeId: CODE, endsAt: new Date(Date.now() + 1500) });
    await http().get('/v1/admin/rules/registry').set(member.auth).expect(200);
    await new Promise((r) => setTimeout(r, 2000));
    expect((await http().get('/v1/admin/rules/registry').set(member.auth).expect(403)).body.code).toBe('NOT_STAFF');
    expect(await app.get(TeamService).expireEndedAccess()).toBeGreaterThanOrEqual(1);
    await http().get('/v1/me').set(member.auth).expect(401);
    const m = await prisma.membership.findFirstOrThrow({ where: { userId: member.userId, role: 'STAFF' } });
    expect(m.status).toBe('EXPIRED');
  });

  it('protects the last Owner', async () => {
    const suspend = await http().post(`/v1/admin/team/members/${owner.userId}/suspend`).set(owner.auth).send({ reason }).expect(409);
    expect(suspend.body.code).toBe('LAST_OWNER');
    await http().post(`/v1/admin/team/members/${owner.userId}/remove`).set(owner.auth).send({ reason }).expect(409);
    const demote = await http()
      .put(`/v1/admin/team/members/${owner.userId}/access`)
      .set(owner.auth)
      .send({ grants: [{ staffRoleId: roleId.analyst, scopeType: 'PLATFORM', scopeId: '*' }], reason })
      .expect(409);
    expect(demote.body.code).toBe('LAST_OWNER');
    await http().put(`/v1/admin/team/roles/${roleId.owner}`).set(owner.auth).send({ nameFr: 'Patron', nameEn: 'Boss', permissions: ['orders.VIEW'], reason }).expect(403);
    await http().get('/v1/me').set(owner.auth).expect(200);
  });

  it('custom roles accept only catalogue permissions and are audited', async () => {
    const bad = await http().post('/v1/admin/team/roles').set(owner.auth).send({ nameFr: 'Rôle', nameEn: 'Role', permissions: ['orders.DESTROY'], reason }).expect(400);
    expect(bad.body.code).toBe('VALIDATION');
    await http().post('/v1/admin/team/roles').set(owner.auth).send({ nameFr: 'Rôle', nameEn: 'Role', permissions: ['*'], reason }).expect(400);
    const ok = await http()
      .post('/v1/admin/team/roles')
      .set(owner.auth)
      .send({ nameFr: 'Lecture commandes', nameEn: 'Order reader', permissions: ['orders.VIEW'], moneyLimits: { refunds: { XAF: '5000' } }, reason })
      .expect(201);
    expect(await prisma.adminAuditLog.count({ where: { targetType: 'staffRole', targetId: ok.body.key } })).toBeGreaterThanOrEqual(1);
  });

  it('managers see only the members inside their scope; customers see nothing', async () => {
    const xt = await staffSession(app, { permissions: ['team.VIEW'], scopeType: 'COUNTRY', scopeId: CODE });
    const xu = await staffSession(app, { position: 'analyst', scopeType: 'COUNTRY', scopeId: OTHER });
    const list = await http().get('/v1/admin/team/members').set(xt.auth).expect(200);
    const ids = list.body.map((m: { userId: string }) => m.userId);
    expect(ids).toContain(xt.userId);
    expect(ids).not.toContain(xu.userId);
    expect(ids).not.toContain(owner.userId);
    await http().get(`/v1/admin/team/members/${xu.userId}`).set(xt.auth).expect(404);
    const c = await customerSession(app);
    await http().get('/v1/admin/team/members').set(c.auth).expect(403);
    await http().post(`/v1/admin/team/members/${xu.userId}/suspend`).set(c.auth).send({ reason }).expect(403);
  });

  it('monthly access review flags unused access', async () => {
    const unused = await staffSession(app, { position: 'marketing', scopeType: 'COUNTRY', scopeId: CODE });
    await prisma.session.updateMany({ where: { userId: unused.userId }, data: { lastUsedAt: new Date(Date.now() - 40 * 86_400_000) } });
    const r = await http().get('/v1/admin/team/access-review').set(owner.auth).expect(200);
    expect(r.body.unusedAfterDays).toBe(30);
    expect(r.body.members.find((m: { userId: string }) => m.userId === unused.userId).unused).toBe(true);
    expect(r.body.members.find((m: { userId: string }) => m.userId === owner.userId).unused).toBe(false);
  });
});
