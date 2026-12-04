import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { badRequest, conflict } from '../common/errors';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

export interface StoredResponse {
  status: number;
  body: unknown;
  replayed: boolean;
}

const KEY = /^[A-Za-z0-9_\-:.]{8,128}$/;
const UNIQUE_VIOLATION = 'P2002';

/** Stable JSON (sorted keys) so the same payload always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

export function assertIdempotencyKey(key: string | undefined): string {
  if (!key) throw badRequest('IDEMPOTENCY_KEY_REQUIRED');
  if (!KEY.test(key)) throw badRequest('IDEMPOTENCY_KEY_INVALID');
  return key;
}

/**
 * Idempotency-Key handling (§6, §2A.8): same key + same payload → the stored
 * response; same key + different payload → 409. The record and the work are
 * written in one transaction, so a retry racing the first request waits for it
 * and then replays its response instead of doing the work twice.
 */
@Injectable()
export class IdempotencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
  ) {}

  /** Returns the stored response for a completed request with this key, or null when the work must run. */
  async replay(scope: string, key: string, payload: unknown): Promise<StoredResponse | null> {
    const requestHash = hash(payload);
    const existing = await this.prisma.idempotencyRecord.findUnique({ where: { scope_key: { scope, key } } });
    if (!existing) return null;
    if (existing.expiresAt <= new Date()) {
      await this.prisma.idempotencyRecord.deleteMany({ where: { id: existing.id, expiresAt: { lte: new Date() } } });
      return null;
    }
    if (existing.requestHash !== requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED');
    if (existing.responseStatus === null) throw conflict('IDEMPOTENCY_IN_PROGRESS');
    return { status: existing.responseStatus, body: existing.responseBody, replayed: true };
  }

  /** Runs `work` once for (scope, key) and stores its response in the same transaction. */
  async run(scope: string, key: string, payload: unknown, work: (tx: Prisma.TransactionClient) => Promise<{ status: number; body: unknown }>): Promise<StoredResponse> {
    const replayed = await this.replay(scope, key, payload);
    if (replayed) return replayed;
    const retention = (await this.rules.get('orders.idempotencyRetention')).value as number;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const record = await tx.idempotencyRecord.create({
          data: { scope, key, requestHash: hash(payload), expiresAt: new Date(Date.now() + retention * 1000) }, // not-a-rule: seconds to ms
        });
        const result = await work(tx);
        const body = JSON.parse(JSON.stringify(result.body)) as Prisma.InputJsonValue;
        await tx.idempotencyRecord.update({ where: { id: record.id }, data: { responseStatus: result.status, responseBody: body } });
        return { status: result.status, body: result.body, replayed: false };
      });
    } catch (e) {
      // A concurrent request with the same key committed first: replay its response.
      if (isUniqueViolation(e)) {
        const again = await this.replay(scope, key, payload);
        if (again) return again;
      }
      throw e;
    }
  }
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === UNIQUE_VIOLATION;
}

function hash(payload: unknown): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}
