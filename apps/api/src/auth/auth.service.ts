import { Injectable } from '@nestjs/common';
import { canEnableLanguage, defaultLocale } from '@yetari/i18n';
import { badRequest, forbidden, tooMany, unauthorized } from '../common/errors';
import type { OtpChannel, OtpPurpose, User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { CryptoService } from './crypto';
import { normaliseEmail, normalisePhone } from './identity';
import { LegalService, type LegalAcceptanceInput } from './legal.service';
import { OtpService } from './otp.service';
import { ADMIN_APP, liveMemberships, SessionService, type AppName, type Tokens } from './session.service';

const SECOND_MS = 1000; // not-a-rule: unit conversion
const MFA_WINDOW_MS = 5 * 60_000; // not-a-rule: time to type the authenticator code after the first step
const PIN_MIN = 4; // not-a-rule: PIN format (§16.20 "4–6 digits")
const PIN_MAX = 6; // not-a-rule: PIN format (§16.20 "4–6 digits")
const DECIMAL = 10; // not-a-rule: digits wrap 9 → 0 when spotting runs like 7890
const DUMMY_PIN_HASH = 'scrypt$16384$8$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export interface Device {
  deviceId: string;
  deviceName?: string | null;
  ip: string | null;
  userAgent: string | null;
}

export type SignInResult =
  | ({ status: 'SIGNED_IN'; user: PublicUser; deviceSecret?: string } & Tokens)
  | { status: 'MFA_REQUIRED'; mfaToken: string; expiresAt: string };

export interface PublicUser {
  id: string;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  preferredLanguage: string;
  countryCode: string | null;
  isNew: boolean;
}

/**
 * Sign-in methods (§10.2, §16.20): phone or e-mail code, WhatsApp fallback,
 * PIN on a trusted device, and mandatory two-step verification for staff.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly legal: LegalService,
    private readonly rules: RulesService,
  ) {}

  async country(code: string | undefined) {
    const c = await this.prisma.country.findUnique({ where: { code: code ?? 'CM' } });
    if (!c || !c.enabled) throw badRequest('VALIDATION', { fields: ['country'] });
    return c;
  }

  /** Methods offered in a country (Rules center `security.signInMethods`). */
  async methods(countryCode: string | null): Promise<string[]> {
    return (await this.rules.get('security.signInMethods', countryCode ? { countryCode } : {})).value as string[];
  }

  private async assertMethod(method: OtpChannel | 'PIN', countryCode: string | null) {
    if (!(await this.methods(countryCode)).includes(method)) throw badRequest('METHOD_NOT_AVAILABLE');
  }

  /** Normalises an identifier for a channel: phone for SMS/WhatsApp, e-mail for EMAIL. */
  async identify(channel: OtpChannel, identifier: string, countryCode?: string) {
    if (channel === 'EMAIL') return { destination: normaliseEmail(identifier), countryCode: countryCode ?? null };
    const c = await this.country(countryCode);
    return { destination: normalisePhone(identifier, c), countryCode: c.code };
  }

  private findUser(channel: OtpChannel, destination: string) {
    return channel === 'EMAIL'
      ? this.prisma.user.findUnique({ where: { email: destination } })
      : this.prisma.user.findUnique({ where: { phoneE164: destination } });
  }

  private async languageFor(requested: string | undefined, countryCode: string | null): Promise<string> {
    if (requested && canEnableLanguage(requested)) {
      const c = countryCode ? await this.prisma.country.findUnique({ where: { code: countryCode } }) : null;
      if (!c || c.languages.includes(requested)) return requested;
    }
    if (countryCode) {
      const c = await this.prisma.country.findUnique({ where: { code: countryCode } });
      if (c) return c.defaultLanguage;
    }
    return defaultLocale;
  }

  async requestCode(input: {
    channel: OtpChannel;
    identifier: string;
    country?: string;
    app: AppName;
    language?: string;
    purpose?: OtpPurpose;
    ip: string | null;
  }) {
    const { destination, countryCode } = await this.identify(input.channel, input.identifier, input.country);
    await this.assertMethod(input.channel, countryCode);
    const user = await this.findUser(input.channel, destination);
    const language = user?.preferredLanguage ?? (await this.languageFor(input.language, countryCode));
    return this.otp.request({
      channel: input.channel,
      destination,
      purpose: input.purpose ?? 'SIGN_IN',
      app: input.app,
      countryCode,
      userId: user?.id ?? null,
      ip: input.ip,
      language,
    });
  }

  async verifyCode(input: {
    challengeId: string;
    code: string;
    app: AppName;
    device: Device;
    trustDevice?: boolean;
    language?: string;
    acceptedLegal?: LegalAcceptanceInput;
    marketingConsent?: boolean;
    displayName?: string;
  }): Promise<SignInResult> {
    const ch = await this.otp.verify(input.challengeId, input.code, { consume: false, purpose: 'SIGN_IN' });
    if (ch.app !== input.app) throw badRequest('OTP_INVALID');
    let user = await this.findUser(ch.channel, ch.destination);
    let isNew = false;

    if (!user) {
      if (input.app === ADMIN_APP) {
        await this.otp.consume(ch.id);
        throw forbidden('NOT_STAFF');
      }
      // New account: the current terms and privacy policy must be accepted first (§16.13).
      await this.legal.assertCovers(input.acceptedLegal ?? [], false);
      await this.otp.consume(ch.id);
      const countryCode = ch.channel === 'EMAIL' ? null : await this.countryOfPhone(ch.destination);
      const language = await this.languageFor(input.language, countryCode);
      user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            phoneE164: ch.channel === 'EMAIL' ? null : ch.destination,
            email: ch.channel === 'EMAIL' ? ch.destination : null,
            displayName: input.displayName?.trim() || null,
            countryCode,
            preferredLanguage: language,
            marketingConsentAt: input.marketingConsent ? new Date() : null,
            memberships: { create: { role: 'CUSTOMER', scopeType: 'PLATFORM', scopeId: '*' } },
          },
        });
        await this.legal.accept(created.id, input.acceptedLegal ?? [], input.device.ip, tx);
        return created;
      });
      isNew = true;
    } else {
      await this.otp.consume(ch.id);
    }
    return this.finishFirstStep(user, input.app, ch.channel, input.device, { isNew, trustDevice: input.trustDevice });
  }

  private async countryOfPhone(e164: string): Promise<string | null> {
    const countries = await this.prisma.country.findMany({ select: { code: true, callingCode: true } });
    return countries.find((c) => e164.startsWith(c.callingCode))?.code ?? null;
  }

  /** After the first factor: staff go to two-step verification, everyone else gets a session. */
  private async finishFirstStep(
    user: User,
    app: AppName,
    method: string,
    device: Device,
    opts: { isNew?: boolean; trustDevice?: boolean },
  ): Promise<SignInResult> {
    if (user.status !== 'ACTIVE') throw forbidden('ACCOUNT_SUSPENDED');
    if (app === ADMIN_APP) {
      const memberships = await this.prisma.membership.findMany({ where: { userId: user.id, role: 'STAFF' } });
      if (liveMemberships(memberships).length === 0) throw forbidden('NOT_STAFF');
      if (!user.totpSecretEnc || !user.totpEnabledAt) throw forbidden('MFA_NOT_ENROLLED');
      const mfaToken = this.crypto.randomToken();
      const expiresAt = new Date(Date.now() + MFA_WINDOW_MS);
      await this.prisma.mfaChallenge.create({
        data: {
          tokenHash: this.crypto.hmac('mfa', mfaToken),
          userId: user.id,
          app,
          deviceId: device.deviceId,
          deviceName: device.deviceName ?? null,
          method,
          expiresAt,
        },
      });
      return { status: 'MFA_REQUIRED', mfaToken, expiresAt: expiresAt.toISOString() };
    }
    let deviceSecret: string | undefined;
    if (opts.trustDevice && method !== 'PIN') deviceSecret = await this.trustDevice(user.id, device);
    const tokens = await this.sessions.create({
      userId: user.id,
      countryCode: user.countryCode,
      app,
      deviceId: device.deviceId,
      deviceName: device.deviceName,
      method,
      mfaVerified: false,
      ip: device.ip,
      userAgent: device.userAgent,
    });
    return { status: 'SIGNED_IN', ...tokens, user: publicUser(user, Boolean(opts.isNew)), ...(deviceSecret ? { deviceSecret } : {}) };
  }

  /** Marks this device as trusted for PIN sign-in; the secret is returned once and stored hashed. */
  async trustDevice(userId: string, device: Device): Promise<string> {
    const secret = this.crypto.randomToken();
    await this.prisma.trustedDevice.upsert({
      where: { userId_deviceId: { userId, deviceId: device.deviceId } },
      create: { userId, deviceId: device.deviceId, name: device.deviceName ?? null, secretHash: this.crypto.hmac('device', secret) },
      update: { secretHash: this.crypto.hmac('device', secret), revokedAt: null, trustedAt: new Date(), name: device.deviceName ?? null },
    });
    return secret;
  }

  async verifyMfa(mfaToken: string, code: string, device: Device): Promise<SignInResult> {
    const ch = await this.prisma.mfaChallenge.findUnique({ where: { tokenHash: this.crypto.hmac('mfa', mfaToken) } });
    if (!ch || ch.consumedAt || ch.expiresAt.getTime() <= Date.now()) throw unauthorized('SESSION_EXPIRED');
    const maxAttempts = (await this.rules.get('security.otp.maxAttempts')).value as number;
    if (ch.attempts >= maxAttempts) throw tooMany('OTP_TOO_MANY_ATTEMPTS');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ch.userId } });
    const step = user.totpSecretEnc ? this.crypto.verifyTotp(this.crypto.decrypt(user.totpSecretEnc), code) : null;
    // A code (time step) can be used only once.
    if (step === null || (user.totpLastStep !== null && step <= user.totpLastStep)) {
      await this.prisma.mfaChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
      throw badRequest('MFA_INVALID', { attemptsLeft: Math.max(0, maxAttempts - ch.attempts - 1) });
    }
    const consumed = await this.prisma.mfaChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count === 0) throw unauthorized('SESSION_EXPIRED');
    await this.prisma.user.update({ where: { id: user.id }, data: { totpLastStep: step } });
    if (user.status !== 'ACTIVE') throw forbidden('ACCOUNT_SUSPENDED');
    const tokens = await this.sessions.create({
      userId: user.id,
      countryCode: user.countryCode,
      app: ADMIN_APP,
      deviceId: ch.deviceId,
      deviceName: ch.deviceName,
      method: `${ch.method}+TOTP`,
      mfaVerified: true,
      ip: device.ip,
      userAgent: device.userAgent,
    });
    return { status: 'SIGNED_IN', ...tokens, user: publicUser(user, false) };
  }

  /**
   * PIN sign-in (§16.20): only on a trusted device; lockout after N wrong tries
   * (Rules center, never off). Unknown accounts and untrusted devices get the
   * same answer, so the endpoint does not reveal who has an account.
   */
  async pinSignIn(input: {
    identifierType: 'PHONE' | 'EMAIL';
    identifier: string;
    country?: string;
    pin: string;
    app: AppName;
    deviceSecret: string;
    device: Device;
  }): Promise<SignInResult> {
    const channel: OtpChannel = input.identifierType === 'EMAIL' ? 'EMAIL' : 'SMS';
    const { destination, countryCode } = await this.identify(channel, input.identifier, input.country);
    await this.assertMethod('PIN', countryCode);
    const user = await this.findUser(channel, destination);
    const trusted = user
      ? await this.prisma.trustedDevice.findUnique({ where: { userId_deviceId: { userId: user.id, deviceId: input.device.deviceId } } })
      : null;
    if (!user || !trusted || trusted.revokedAt || !this.crypto.equalHmac('device', input.deviceSecret, trusted.secretHash)) {
      await this.crypto.verifyPin(input.pin, DUMMY_PIN_HASH); // same work either way
      throw forbidden('UNTRUSTED_DEVICE');
    }
    if (user.pinLockedUntil && user.pinLockedUntil.getTime() > Date.now()) throw forbidden('PIN_LOCKED');
    const ok = user.pinHash ? await this.crypto.verifyPin(input.pin, user.pinHash) : (await this.crypto.verifyPin(input.pin, DUMMY_PIN_HASH), false);
    if (!ok) {
      const scope = user.countryCode;
      const [limit, lockFor] = await Promise.all([
        this.rules.get('security.pin.lockoutAttempts', scope ? { countryCode: scope } : {}),
        this.rules.get('security.pin.lockoutDuration', scope ? { countryCode: scope } : {}),
      ]);
      const rows = await this.prisma.$queryRaw<{ pinFailedAttempts: number }[]>`
        UPDATE "User" SET "pinFailedAttempts" = "pinFailedAttempts" + 1 WHERE "id" = ${user.id}::uuid
        RETURNING "pinFailedAttempts"`;
      const failed = rows[0]?.pinFailedAttempts ?? 0;
      if (failed >= (limit.value as number)) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { pinFailedAttempts: 0, pinLockedUntil: new Date(Date.now() + (lockFor.value as number) * SECOND_MS) },
        });
        throw forbidden('PIN_LOCKED');
      }
      throw badRequest('PIN_INVALID', { attemptsLeft: (limit.value as number) - failed });
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { pinFailedAttempts: 0, pinLockedUntil: null } });
    await this.prisma.trustedDevice.update({ where: { id: trusted.id }, data: { lastUsedAt: new Date() } });
    return this.finishFirstStep(user, input.app, 'PIN', input.device, {});
  }

  /** Sets or changes the PIN. Needs a recent code verification (step-up), §2C sensitive change. */
  async setPin(userId: string, pin: string): Promise<void> {
    assertPinFormat(pin);
    await this.prisma.user.update({
      where: { id: userId },
      data: { pinHash: await this.crypto.hashPin(pin), pinSetAt: new Date(), pinFailedAttempts: 0, pinLockedUntil: null },
    });
  }

  async stepUpWindowOk(p: { stepUpAt: Date | null; sessionCreatedAt: Date; sessionMethod: string }): Promise<boolean> {
    const window = ((await this.rules.get('security.stepUp.window')).value as number) * SECOND_MS;
    const fresh = (d: Date | null) => d !== null && Date.now() - d.getTime() <= window;
    // A sign-in with a code (not a PIN) also counts as a fresh verification.
    return fresh(p.stepUpAt) || (!p.sessionMethod.startsWith('PIN') && fresh(p.sessionCreatedAt));
  }
}

export function publicUser(u: User, isNew: boolean): PublicUser {
  return {
    id: u.id,
    displayName: u.displayName,
    phone: u.phoneE164,
    email: u.email,
    preferredLanguage: u.preferredLanguage,
    countryCode: u.countryCode,
    isNew,
  };
}

/** 4–6 digits, not trivial (all same digit or a straight run). */
export function assertPinFormat(pin: string): void {
  if (!new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(pin)) throw badRequest('PIN_FORMAT');
  const digits = [...pin].map(Number);
  const same = digits.every((d) => d === digits[0]);
  const up = digits.every((d, i) => i === 0 || d === (digits[i - 1]! + 1) % DECIMAL);
  const down = digits.every((d, i) => i === 0 || d === (digits[i - 1]! + DECIMAL - 1) % DECIMAL);
  if (same || up || down) throw badRequest('PIN_TOO_SIMPLE');
}
