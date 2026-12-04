import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { MessageKey } from '@yetari/i18n';
import { badRequest, tooMany } from '../common/errors';
import type { OtpChannel, OtpPurpose } from '../generated/prisma/client';
import { MessagingService } from '../messaging/messaging.service';
import { mask } from '../messaging/mock-outbox';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { CryptoService } from './crypto';

const SECOND_MS = 1000; // not-a-rule: unit conversion
const HOUR_MS = 3_600_000; // not-a-rule: unit conversion (rate-limit window is "per hour" by definition)
const MINUTE_S = 60; // not-a-rule: unit conversion

const TEMPLATES: Record<OtpChannel, { text: MessageKey; subject?: MessageKey }> = {
  SMS: { text: 'sms.otp' },
  WHATSAPP: { text: 'whatsapp.otp' },
  EMAIL: { text: 'email.otp.body', subject: 'email.otp.subject' },
};

export interface OtpRequest {
  channel: OtpChannel;
  /** Already normalised (E.164 phone or lower-case e-mail). */
  destination: string;
  purpose: OtpPurpose;
  app: string;
  countryCode: string | null;
  userId?: string | null;
  ip: string | null;
  language: string;
}

export interface VerifiedChallenge {
  id: string;
  channel: OtpChannel;
  purpose: OtpPurpose;
  destination: string;
  userId: string | null;
  app: string;
}

/**
 * One-time codes (§10.2, §16.20): CSPRNG codes stored only as HMACs, expiry,
 * single use, resend cooldown, limited attempts per code, request limits per
 * destination and per IP. All limits come from the Rules center within the
 * locked security floors. Responses never reveal whether an account exists.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly rules: RulesService,
    private readonly messaging: MessagingService,
  ) {}

  private async num(key: string, countryCode: string | null): Promise<number> {
    const r = await this.rules.get(key, countryCode ? { countryCode } : {});
    return r.value as number;
  }

  async request(req: OtpRequest) {
    const scope = req.countryCode;
    const [expiry, maxAttempts, cooldown, perDest, perIp] = await Promise.all([
      this.num('security.otp.expiry', scope),
      this.num('security.otp.maxAttempts', scope),
      this.num('security.otp.resendCooldown', scope),
      this.num('security.otp.maxPerDestinationPerHour', scope),
      this.num('security.otp.maxPerIpPerHour', scope),
    ]);
    const destinationHash = this.crypto.hmac('otp-destination', req.destination);
    const ipHash = req.ip ? this.crypto.hmac('otp-ip', req.ip) : null;
    const now = new Date();
    const hourAgo = new Date(now.getTime() - HOUR_MS);
    const id = randomUUID();
    const code = this.crypto.otpCode();

    const challenge = await this.prisma.$transaction(async (tx) => {
      // Serialise requests for the same destination so cooldown and limits cannot be raced.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${destinationHash}))`;
      const last = await tx.otpChallenge.findFirst({ where: { destinationHash }, orderBy: { createdAt: 'desc' } });
      if (last) {
        const wait = last.createdAt.getTime() + cooldown * SECOND_MS - now.getTime();
        if (wait > 0) throw tooMany('OTP_COOLDOWN', { retryAfterSeconds: Math.ceil(wait / SECOND_MS) });
      }
      const sentToDestination = await tx.otpChallenge.count({ where: { destinationHash, createdAt: { gte: hourAgo } } });
      if (sentToDestination >= perDest) throw tooMany('OTP_RATE_LIMITED');
      if (ipHash) {
        const sentFromIp = await tx.otpChallenge.count({ where: { ipHash, createdAt: { gte: hourAgo } } });
        if (sentFromIp >= perIp) throw tooMany('OTP_RATE_LIMITED');
      }
      return tx.otpChallenge.create({
        data: {
          id,
          channel: req.channel,
          purpose: req.purpose,
          destinationHash,
          destination: req.destination,
          userId: req.userId ?? null,
          app: req.app,
          codeHash: this.crypto.hmac('otp-code', `${id}:${code}`),
          maxAttempts,
          expiresAt: new Date(now.getTime() + expiry * SECOND_MS),
          ipHash,
        },
      });
    });

    await this.messaging.send(
      req.channel,
      req.destination,
      TEMPLATES[req.channel],
      { code, minutes: Math.ceil(expiry / MINUTE_S) },
      req.language,
    );

    return {
      challengeId: challenge.id,
      channel: challenge.channel,
      destination: mask(req.destination),
      expiresAt: challenge.expiresAt.toISOString(),
      resendAvailableAt: new Date(now.getTime() + cooldown * SECOND_MS).toISOString(),
    };
  }

  /**
   * Checks a code. A wrong code uses one attempt (atomically, so parallel
   * guesses cannot exceed the limit). A right code is consumed only when
   * `consume` is true, so the caller can first ask for missing information
   * (e.g. terms acceptance) without making the person request a new code.
   */
  async verify(challengeId: string, code: string, opts: { consume: boolean; purpose: OtpPurpose }): Promise<VerifiedChallenge> {
    if (!/^[0-9a-f-]{36}$/i.test(challengeId)) throw badRequest('OTP_INVALID');
    const c = await this.prisma.otpChallenge.findUnique({ where: { id: challengeId } });
    if (!c || c.consumedAt || c.purpose !== opts.purpose) throw badRequest('OTP_INVALID');
    if (c.expiresAt.getTime() <= Date.now()) throw badRequest('OTP_EXPIRED');
    if (c.attempts >= c.maxAttempts) throw tooMany('OTP_TOO_MANY_ATTEMPTS');

    if (!/^\d{6}$/.test(code) || !this.crypto.equalHmac('otp-code', `${c.id}:${code}`, c.codeHash)) {
      const used = await this.prisma.$executeRaw`
        UPDATE "OtpChallenge" SET "attempts" = "attempts" + 1
        WHERE "id" = ${c.id}::uuid AND "consumedAt" IS NULL AND "attempts" < "maxAttempts"`;
      if (used === 0) throw tooMany('OTP_TOO_MANY_ATTEMPTS');
      const attemptsLeft = c.maxAttempts - c.attempts - 1;
      if (attemptsLeft <= 0) throw tooMany('OTP_TOO_MANY_ATTEMPTS');
      throw badRequest('OTP_INVALID', { attemptsLeft });
    }
    if (opts.consume) await this.consume(c.id);
    return { id: c.id, channel: c.channel, purpose: c.purpose, destination: c.destination, userId: c.userId, app: c.app };
  }

  /** Single use: only the first caller can consume a code. */
  async consume(challengeId: string): Promise<void> {
    const n = await this.prisma.$executeRaw`
      UPDATE "OtpChallenge" SET "consumedAt" = now()
      WHERE "id" = ${challengeId}::uuid AND "consumedAt" IS NULL AND "expiresAt" > now()`;
    if (n === 0) throw badRequest('OTP_INVALID');
  }
}
