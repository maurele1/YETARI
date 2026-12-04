import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CryptoService } from '../../src/auth/crypto';
import { SessionService } from '../../src/auth/session.service';
import { MockOutbox } from '../../src/messaging/mock-outbox';
import { PrismaService } from '../../src/prisma/prisma.service';
import { bootApp } from './support/app';
import { currentLegal, customerSession, deviceId, ip, lastCode, phone, staffSession } from './support/auth';

/** Sign-in protections (§10.2, §16.20, §16.40): codes, PIN, staff two-step verification, sessions, legal, language. */
describe('Sign-in and sessions on a real database', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await bootApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  function requestCode(identifier: string, opts: { channel?: string; app?: string; from?: string } = {}) {
    return http()
      .post('/v1/auth/otp/request')
      .set('x-forwarded-for', opts.from ?? ip())
      .send({ channel: opts.channel ?? 'SMS', identifier, country: 'CM', app: opts.app ?? 'customer' });
  }

  function verify(challengeId: string, code: string, extra: Record<string, unknown> = {}) {
    return http()
      .post('/v1/auth/otp/verify')
      .send({ challengeId, code, app: 'customer', deviceId: deviceId(), ...extra });
  }

  /** Moves earlier codes for a destination out of the resend cooldown. */
  async function cool(destination: string) {
    await prisma.$executeRaw`UPDATE "OtpChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE "destination" = ${destination}`;
  }

  /** Signs a brand-new customer up with a phone code; returns tokens and the device used. */
  async function signUp(extra: Record<string, unknown> = {}) {
    const p = phone();
    const r = await requestCode(p).expect(200);
    const dev = deviceId();
    const res = await verify(r.body.challengeId, lastCode(app, p), { deviceId: dev, acceptedLegal: await currentLegal(app), ...extra }).expect(200);
    await cool(p);
    return { phone: p, device: dev, ...res.body };
  }

  describe('one-time codes', () => {
    it('signs a new customer up only after the current terms are accepted, without wasting the code', async () => {
      const p = phone();
      const r = await requestCode(p).expect(200);
      expect(r.body.destination).not.toContain(p.slice(4, -2)); // masked
      const code = lastCode(app, p);
      const refused = await verify(r.body.challengeId, code).expect(409);
      expect(refused.body.code).toBe('TERMS_ACCEPTANCE_REQUIRED');
      const ok = await verify(r.body.challengeId, code, { acceptedLegal: await currentLegal(app), language: 'en' }).expect(200);
      expect(ok.body.status).toBe('SIGNED_IN');
      expect(ok.body.user.isNew).toBe(true);
      expect(ok.body.user.preferredLanguage).toBe('en');
      const user = await prisma.user.findUniqueOrThrow({ where: { phoneE164: p }, include: { memberships: true } });
      expect(user.memberships.map((m) => m.role)).toEqual(['CUSTOMER']);
      expect(await prisma.legalAcceptance.count({ where: { userId: user.id } })).toBe(2);
    });

    it('stores only a hash of the code and accepts it once', async () => {
      const s = await signUp();
      const r = await requestCode(s.phone).expect(200);
      const code = lastCode(app, s.phone);
      const row = await prisma.otpChallenge.findUniqueOrThrow({ where: { id: r.body.challengeId } });
      expect(row.codeHash).not.toContain(code);
      expect(JSON.stringify(row)).not.toContain(`"${code}"`);
      await verify(r.body.challengeId, code).expect(200);
      const again = await verify(r.body.challengeId, code).expect(400);
      expect(again.body.code).toBe('OTP_INVALID');
    });

    it('answers the same way for known and unknown numbers (no account enumeration)', async () => {
      const known = await signUp();
      const a = await requestCode(known.phone).expect(200);
      const b = await requestCode(phone()).expect(200);
      expect(Object.keys(a.body).sort()).toEqual(Object.keys(b.body).sort());
      expect(a.body.channel).toBe(b.body.channel);
    });

    it('enforces the resend cooldown', async () => {
      const p = phone();
      await requestCode(p).expect(200);
      const r = await requestCode(p).expect(429);
      expect(r.body.code).toBe('OTP_COOLDOWN');
      expect(r.body.retryAfterSeconds).toBeGreaterThan(0);
    });

    it('limits codes per number per hour', async () => {
      const p = phone();
      for (let i = 0; i < 5; i++) {
        await requestCode(p).expect(200);
        await prisma.$executeRaw`UPDATE "OtpChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE "destination" = ${p}`;
      }
      const r = await requestCode(p).expect(429);
      expect(r.body.code).toBe('OTP_RATE_LIMITED');
    });

    it('limits codes per address per hour', async () => {
      const from = ip();
      for (let i = 0; i < 30; i++) await requestCode(phone(), { from }).expect(200);
      const r = await requestCode(phone(), { from }).expect(429);
      expect(r.body.code).toBe('OTP_RATE_LIMITED');
      await requestCode(phone()).expect(200); // other addresses are not affected
    });

    it('locks a code after too many wrong attempts, even if the right code follows', async () => {
      const p = phone();
      const r = await requestCode(p).expect(200);
      const code = lastCode(app, p);
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 4; i++) {
        const res = await verify(r.body.challengeId, wrong).expect(400);
        expect(res.body.attemptsLeft).toBe(4 - i);
      }
      expect((await verify(r.body.challengeId, wrong).expect(429)).body.code).toBe('OTP_TOO_MANY_ATTEMPTS');
      expect((await verify(r.body.challengeId, code, { acceptedLegal: await currentLegal(app) }).expect(429)).body.code).toBe('OTP_TOO_MANY_ATTEMPTS');
    });

    it('refuses an expired code', async () => {
      const p = phone();
      const r = await requestCode(p).expect(200);
      await prisma.otpChallenge.update({ where: { id: r.body.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await verify(r.body.challengeId, lastCode(app, p)).expect(400)).body.code).toBe('OTP_EXPIRED');
    });

    it('refuses a code requested for another app', async () => {
      const p = phone();
      const r = await requestCode(p, { app: 'rider' }).expect(200);
      expect((await verify(r.body.challengeId, lastCode(app, p), { acceptedLegal: await currentLegal(app) }).expect(400)).body.code).toBe('OTP_INVALID');
    });

    it('signs in by e-mail code and by WhatsApp code (§16.20)', async () => {
      const email = `Someone.${Date.now()}@Example.com`;
      const r = await requestCode(email, { channel: 'EMAIL' }).expect(200);
      const lower = email.toLowerCase();
      const mail = app.get(MockOutbox).list(lower)[0]!;
      expect(mail.channel).toBe('EMAIL');
      expect(mail.subject).toBeTruthy();
      const ok = await verify(r.body.challengeId, lastCode(app, lower), { acceptedLegal: await currentLegal(app) }).expect(200);
      expect(ok.body.user.email).toBe(lower);

      const p = phone();
      const w = await requestCode(p, { channel: 'WHATSAPP' }).expect(200);
      expect(app.get(MockOutbox).list(p)[0]!.channel).toBe('WHATSAPP');
      await verify(w.body.challengeId, lastCode(app, p), { acceptedLegal: await currentLegal(app) }).expect(200);
    });

    it('rejects malformed numbers and e-mails with stable error codes', async () => {
      expect((await requestCode('12').expect(400)).body.code).toBe('VALIDATION');
      expect((await requestCode('+33612345678').expect(400)).body.code).toBe('PHONE_INVALID');
      expect((await requestCode('not-an-email', { channel: 'EMAIL' }).expect(400)).body.code).toBe('EMAIL_INVALID');
    });
  });

  describe('PIN on a trusted device', () => {
    it('sets a PIN after a fresh code, signs in only on that device, and locks after wrong PINs', async () => {
      const s = await signUp({ trustDevice: true });
      expect(s.deviceSecret).toBeTruthy();
      const auth = { authorization: `Bearer ${s.accessToken}` };
      expect((await http().put('/v1/me/pin').set(auth).send({ pin: '1234', deviceId: s.device }).expect(400)).body.code).toBe('PIN_TOO_SIMPLE');
      expect((await http().put('/v1/me/pin').set(auth).send({ pin: '12a4', deviceId: s.device }).expect(400)).body.code).toBe('PIN_FORMAT');
      const set = await http().put('/v1/me/pin').set(auth).send({ pin: '2580', deviceId: s.device }).expect(200);
      const secret = set.body.deviceSecret as string;
      const user = await prisma.user.findUniqueOrThrow({ where: { phoneE164: s.phone } });
      expect(user.pinHash).toMatch(/^scrypt\$/);
      expect(user.pinHash).not.toContain('2580');

      const pinSignIn = (pin: string, dev = s.device, deviceSecret = secret) =>
        http().post('/v1/auth/pin/sign-in').send({ identifierType: 'PHONE', identifier: s.phone, country: 'CM', pin, app: 'customer', deviceSecret, deviceId: dev });

      expect((await pinSignIn('2580', deviceId()).expect(403)).body.code).toBe('UNTRUSTED_DEVICE');
      expect((await pinSignIn('2580', s.device, 'x'.repeat(43)).expect(403)).body.code).toBe('UNTRUSTED_DEVICE');
      const ok = await pinSignIn('2580').expect(200);
      expect(ok.body.status).toBe('SIGNED_IN');

      for (let i = 0; i < 4; i++) expect((await pinSignIn('9731').expect(400)).body.code).toBe('PIN_INVALID');
      expect((await pinSignIn('9731').expect(403)).body.code).toBe('PIN_LOCKED');
      expect((await pinSignIn('2580').expect(403)).body.code).toBe('PIN_LOCKED');
    });

    it('needs a recent code to set a PIN when signed in with a PIN', async () => {
      const s = await signUp({ trustDevice: true });
      const auth = { authorization: `Bearer ${s.accessToken}` };
      const set = await http().put('/v1/me/pin').set(auth).send({ pin: '2580', deviceId: s.device }).expect(200);
      const pinSession = await http()
        .post('/v1/auth/pin/sign-in')
        .send({ identifierType: 'PHONE', identifier: s.phone, country: 'CM', pin: '2580', app: 'customer', deviceSecret: set.body.deviceSecret, deviceId: s.device })
        .expect(200);
      const pinAuth = { authorization: `Bearer ${pinSession.body.accessToken}` };
      expect((await http().put('/v1/me/pin').set(pinAuth).send({ pin: '3691', deviceId: s.device }).expect(403)).body.code).toBe('STEP_UP_REQUIRED');
      const step = await http().post('/v1/me/step-up/request').set(pinAuth).set('x-forwarded-for', ip()).send({}).expect(200);
      await http().post('/v1/me/step-up/verify').set(pinAuth).send({ challengeId: step.body.challengeId, code: lastCode(app, s.phone) }).expect(200);
      await http().put('/v1/me/pin').set(pinAuth).send({ pin: '3691', deviceId: s.device }).expect(200);
    });
  });

  describe('staff sign-in (mandatory two-step verification)', () => {
    it('refuses the admin app to people who are not staff', async () => {
      const c = await signUp();
      const r = await requestCode(c.phone, { app: 'admin' }).expect(200);
      const res = await verify(r.body.challengeId, lastCode(app, c.phone), { app: 'admin' }).expect(403);
      expect(res.body.code).toBe('NOT_STAFF');
      const unknown = phone();
      const u = await requestCode(unknown, { app: 'admin' }).expect(200);
      expect((await verify(u.body.challengeId, lastCode(app, unknown), { app: 'admin' }).expect(403)).body.code).toBe('NOT_STAFF');
      expect(await prisma.user.count({ where: { phoneE164: unknown } })).toBe(0);
    });

    it('asks for the authenticator code after the phone code, and refuses a replayed code', async () => {
      const staff = await staffSession(app, { position: 'analyst' });
      const user = await prisma.user.findUniqueOrThrow({ where: { id: staff.userId } });
      const crypto = app.get(CryptoService);
      const signIn = async () => {
        const r = await requestCode(user.phoneE164!, { app: 'admin' }).expect(200);
        await prisma.$executeRaw`UPDATE "OtpChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE "destination" = ${user.phoneE164}`;
        const first = await verify(r.body.challengeId, lastCode(app, user.phoneE164!), { app: 'admin' }).expect(200);
        expect(first.body.status).toBe('MFA_REQUIRED');
        expect(first.body.accessToken).toBeUndefined();
        return first.body.mfaToken as string;
      };
      const mfaToken = await signIn();
      expect((await http().post('/v1/auth/mfa/verify').send({ mfaToken, code: '000000' }).expect(400)).body.code).toBe('MFA_INVALID');
      const code = crypto.totpCode(staff.totpSecret!);
      const ok = await http().post('/v1/auth/mfa/verify').send({ mfaToken, code }).expect(200);
      expect(ok.body.status).toBe('SIGNED_IN');
      await http().get('/v1/admin/rules/registry').set({ authorization: `Bearer ${ok.body.accessToken}` }).expect(200);
      // Same authenticator code again (same time step) is refused.
      const second = await signIn();
      expect((await http().post('/v1/auth/mfa/verify').send({ mfaToken: second, code }).expect(400)).body.code).toBe('MFA_INVALID');
    });

    it('gives no staff permissions outside the admin app, and none to an admin session without two-step verification', async () => {
      const staff = await staffSession(app, { position: 'owner' });
      const sessions = app.get(SessionService);
      const base = { userId: staff.userId, countryCode: null, deviceId: deviceId(), method: 'SMS', ip: null, userAgent: null };
      const customerApp = await sessions.create({ ...base, app: 'customer', mfaVerified: false });
      const res = await http().get('/v1/admin/rules/registry').set({ authorization: `Bearer ${customerApp.accessToken}` }).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
      const noMfa = await sessions.create({ ...base, app: 'admin', mfaVerified: false });
      expect((await http().get('/v1/me').set({ authorization: `Bearer ${noMfa.accessToken}` }).expect(403)).body.code).toBe('NOT_STAFF');
    });
  });

  describe('sessions', () => {
    it('rotates refresh tokens and revokes the session when an old one is reused', async () => {
      const s = await signUp();
      const r1 = await http().post('/v1/auth/refresh').send({ refreshToken: s.refreshToken }).expect(200);
      expect(r1.body.refreshToken).not.toBe(s.refreshToken);
      await http().get('/v1/me').set({ authorization: `Bearer ${r1.body.accessToken}` }).expect(200);
      await http().get('/v1/me').set({ authorization: `Bearer ${s.accessToken}` }).expect(401);
      // Stolen copy of the first refresh token: the whole session ends.
      await http().post('/v1/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
      await http().get('/v1/me').set({ authorization: `Bearer ${r1.body.accessToken}` }).expect(401);
      await http().post('/v1/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401);
    });

    it('expires access tokens', async () => {
      const c = await customerSession(app);
      await prisma.session.update({ where: { id: c.sessionId }, data: { accessExpiresAt: new Date(Date.now() - 1000) } });
      expect((await http().get('/v1/me').set(c.auth).expect(401)).body.code).toBe('SESSION_EXPIRED');
    });

    it('logs out everywhere at once and lists only the person’s own sessions', async () => {
      const a = await customerSession(app);
      const b = await customerSession(app);
      const second = await app.get(SessionService).create({ userId: a.userId, countryCode: 'CM', app: 'customer', deviceId: deviceId(), method: 'SMS', mfaVerified: false, ip: null, userAgent: null });
      const list = await http().get('/v1/me/sessions').set(a.auth).expect(200);
      expect(list.body.map((s: { id: string }) => s.id).sort()).toEqual([a.sessionId, second.sessionId].sort());
      // Someone else's session cannot be ended (it is simply not found).
      await http().delete(`/v1/me/sessions/${b.sessionId}`).set(a.auth).expect(404);
      await http().get('/v1/me').set(b.auth).expect(200);
      const out = await http().post('/v1/auth/logout-all').set(a.auth).expect(200);
      expect(out.body.revoked).toBe(2);
      await http().get('/v1/me').set(a.auth).expect(401);
      await http().get('/v1/me').set({ authorization: `Bearer ${second.accessToken}` }).expect(401);
      await http().get('/v1/me').set(b.auth).expect(200);
    });

    it('refuses suspended accounts at once', async () => {
      const c = await customerSession(app);
      await prisma.user.update({ where: { id: c.userId }, data: { status: 'SUSPENDED' } });
      expect((await http().get('/v1/me').set(c.auth).expect(401)).body.code).toBe('ACCOUNT_SUSPENDED');
    });
  });

  describe('language (§12.8)', () => {
    it('saves the language on the server and refuses languages that are not ready', async () => {
      const c = await customerSession(app);
      expect((await http().patch('/v1/me').set(c.auth).send({ preferredLanguage: 'pt' }).expect(400)).body.code).toBe('LANGUAGE_NOT_READY');
      expect((await http().patch('/v1/me').set(c.auth).send({ preferredLanguage: 'xx' }).expect(400)).body.code).toBe('LANGUAGE_NOT_READY');
      await http().patch('/v1/me').set(c.auth).send({ preferredLanguage: 'en' }).expect(200);
      expect((await http().get('/v1/me').set(c.auth).expect(200)).body.user.preferredLanguage).toBe('en');
    });

    it('sends codes in the account’s language', async () => {
      const c = await customerSession(app);
      await http().patch('/v1/me').set(c.auth).send({ preferredLanguage: 'en' }).expect(200);
      await requestCode(c.phone).expect(200);
      const en = app.get(MockOutbox).list(c.phone)[0]!.body;
      const d = await customerSession(app);
      await requestCode(d.phone).expect(200);
      const fr = app.get(MockOutbox).list(d.phone)[0]!.body;
      expect(en.replace(/\d{6}/, '')).not.toBe(fr.replace(/\d{6}/, ''));
    });
  });

  describe('terms and privacy versions (§16.13)', () => {
    it('asks everyone to accept a newly published version before continuing', async () => {
      const owner = await staffSession(app, { position: 'owner' });
      const c = await customerSession(app);
      await http().get('/v1/me/sessions').set(c.auth).expect(200);
      const version = `test-${Date.now()}`;
      await http()
        .post('/v1/admin/legal')
        .set(owner.auth)
        .send({ kind: 'TERMS', version, titleFr: 'Conditions', titleEn: 'Terms', bodyFr: 'Texte de test assez long.', bodyEn: 'Long enough test text.', reason: 'test version' })
        .expect(201);
      const blocked = await http().get('/v1/me/sessions').set(c.auth).expect(403);
      expect(blocked.body.code).toBe('LEGAL_ACCEPTANCE_REQUIRED');
      const me = await http().get('/v1/me').set(c.auth).expect(200);
      expect(me.body.legalPending).toEqual([`TERMS@${version}`]);
      await http().post('/v1/me/legal/accept').set(c.auth).send({ accepted: [{ kind: 'TERMS', version }] }).expect(200);
      await http().get('/v1/me/sessions').set(c.auth).expect(200);
      const audit = await prisma.adminAuditLog.findFirst({ where: { action: { startsWith: 'legal.' }, actorId: owner.userId } });
      expect(audit).not.toBeNull();
      // Acceptances are append-only.
      await expect(prisma.$executeRaw`DELETE FROM "LegalAcceptance" WHERE "userId" = ${c.userId}::uuid`).rejects.toThrow(/append-only/);
    });

    it('a customer cannot publish legal texts', async () => {
      const c = await customerSession(app);
      await http()
        .post('/v1/admin/legal')
        .set(c.auth)
        .send({ kind: 'TERMS', version: 'x', titleFr: 'xx', titleEn: 'xx', bodyFr: 'x'.repeat(20), bodyEn: 'x'.repeat(20), reason: 'nope' })
        .expect(403);
    });
  });
});
