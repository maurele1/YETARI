import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { CryptoService } from '../../../src/auth/crypto';
import { LegalService } from '../../../src/auth/legal.service';
import { SessionService } from '../../../src/auth/session.service';
import { MockOutbox } from '../../../src/messaging/mock-outbox';
import { PrismaService } from '../../../src/prisma/prisma.service';

/** A fresh Cameroon-format mobile number (+2376XXXXXXXX), unique per call. */
export function phone(): string {
  return `+2376${String(randomInt(0, 99_999_999)).padStart(8, '0')}`;
}

export interface TestPerson {
  userId: string;
  token: string;
  sessionId: string;
  auth: { authorization: string };
  totpSecret?: string;
}

async function acceptAll(app: INestApplication, userId: string, staff: boolean) {
  const legal = app.get(LegalService);
  const docs = (await legal.current()).filter((d) => legal.requiredKinds(staff).includes(d.kind));
  await legal.accept(
    userId,
    docs.map((d) => ({ kind: d.kind as 'TERMS' | 'PRIVACY' | 'STAFF_CONFIDENTIALITY', version: d.version })),
    null,
  );
}

/**
 * Staff member signed in to the admin (two-step verified) with either an
 * existing position (`position`) or a custom role holding `permissions`.
 */
export async function staffSession(
  app: INestApplication,
  opts: { position?: string; permissions?: string[]; scopeType?: 'PLATFORM' | 'COUNTRY' | 'CITY'; scopeId?: string; name?: string; endsAt?: Date },
): Promise<TestPerson> {
  const prisma = app.get(PrismaService);
  const crypto = app.get(CryptoService);
  const role = opts.position
    ? await prisma.staffRole.findUniqueOrThrow({ where: { key: opts.position } })
    : await prisma.staffRole.create({
        data: { key: `test-${randomUUID()}`, nameFr: 'Test', nameEn: 'Test', permissions: opts.permissions ?? [] },
      });
  const secret = crypto.newTotpSecret();
  const user = await prisma.user.create({
    data: {
      phoneE164: phone(),
      displayName: opts.name ?? 'Staff',
      totpSecretEnc: crypto.encrypt(secret),
      totpEnabledAt: new Date(),
      memberships: {
        create: {
          role: 'STAFF',
          staffRoleId: role.id,
          scopeType: opts.scopeType ?? 'PLATFORM',
          scopeId: opts.scopeId ?? '*',
          endsAt: opts.endsAt ?? null,
        },
      },
    },
  });
  await acceptAll(app, user.id, true);
  const t = await app.get(SessionService).create({
    userId: user.id,
    countryCode: null,
    app: 'admin',
    deviceId: `test-${randomUUID()}`,
    method: 'SMS+TOTP',
    mfaVerified: true,
    ip: null,
    userAgent: null,
  });
  return { userId: user.id, token: t.accessToken, sessionId: t.sessionId, auth: { authorization: `Bearer ${t.accessToken}` }, totpSecret: secret };
}

/** Customer signed in to the customer app. */
export async function customerSession(app: INestApplication): Promise<TestPerson & { phone: string }> {
  const prisma = app.get(PrismaService);
  const p = phone();
  const user = await prisma.user.create({
    data: { phoneE164: p, countryCode: 'CM', memberships: { create: { role: 'CUSTOMER', scopeType: 'PLATFORM', scopeId: '*' } } },
  });
  await acceptAll(app, user.id, false);
  const t = await app.get(SessionService).create({
    userId: user.id,
    countryCode: 'CM',
    app: 'customer',
    deviceId: `test-${randomUUID()}`,
    method: 'SMS',
    mfaVerified: false,
    ip: null,
    userAgent: null,
  });
  return { userId: user.id, phone: p, token: t.accessToken, sessionId: t.sessionId, auth: { authorization: `Bearer ${t.accessToken}` } };
}

export function lastCode(app: INestApplication, to: string): string {
  const code = app.get(MockOutbox).lastCode(to);
  if (!code) throw new Error(`No code sent to ${to}`);
  return code;
}

export async function currentLegal(app: INestApplication, staff = false) {
  const legal = app.get(LegalService);
  return (await legal.current()).filter((d) => legal.requiredKinds(staff).includes(d.kind)).map((d) => ({ kind: d.kind, version: d.version }));
}

/** A fresh client address (sent as X-Forwarded-For; the test app trusts the proxy). */
export function ip(): string {
  return `10.${randomInt(0, 255)}.${randomInt(0, 255)}.${randomInt(1, 254)}`;
}

export function deviceId(): string {
  return `device-${randomUUID()}`;
}

/** Someone signed in to a partner app with the given memberships (merchant owner/staff, rider, pharmacist). */
export async function memberSession(
  app: INestApplication,
  memberships: Array<{ role: 'MERCHANT_OWNER' | 'MERCHANT_STAFF' | 'RIDER' | 'PHARMACIST'; scopeType: 'MERCHANT' | 'STORE' | 'CITY' | 'COUNTRY'; scopeId: string; permissions?: string[] }>,
  appName: 'partner' | 'rider' = 'partner',
): Promise<TestPerson> {
  const prisma = app.get(PrismaService);
  const user = await prisma.user.create({
    data: { phoneE164: phone(), countryCode: 'CM', memberships: { create: memberships.map((m) => ({ ...m, permissions: m.permissions ?? [] })) } },
  });
  await acceptAll(app, user.id, false);
  const t = await app.get(SessionService).create({
    userId: user.id,
    countryCode: 'CM',
    app: appName,
    deviceId: `test-${randomUUID()}`,
    method: 'SMS',
    mfaVerified: false,
    ip: null,
    userAgent: null,
  });
  return { userId: user.id, token: t.accessToken, sessionId: t.sessionId, auth: { authorization: `Bearer ${t.accessToken}` } };
}
