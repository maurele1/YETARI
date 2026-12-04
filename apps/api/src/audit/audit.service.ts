import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEntry {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
  reason: string;
  ip?: string | null;
}

type Tx = Prisma.TransactionClient | PrismaService;

/**
 * Append-only admin audit log (§16.11). Write it inside the same transaction
 * as the change it describes, so a change can never exist without its entry.
 * Full actor identities arrive with authentication in step 1.3.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry, tx: Tx = this.prisma): Promise<void> {
    await tx.adminAuditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        before: toJson(entry.before),
        after: toJson(entry.after),
        reason: entry.reason,
        ip: entry.ip ?? null,
      },
    });
  }

  listForTargetPrefix(targetType: string, prefix: string, take = 100) {
    return this.prisma.adminAuditLog.findMany({
      where: { targetType, targetId: { startsWith: prefix } },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  list(targetType: string, targetId: string, take = 100) {
    return this.prisma.adminAuditLog.findMany({
      where: { targetType, targetId },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }
}

function toJson(v: unknown): Prisma.InputJsonValue | undefined {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
}
