import { Injectable } from '@nestjs/common';
import type { LedgerJournal, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/** Ledger accounts (§8.1), one per currency; the id carries the owner. */
export const Account = {
  providerClearing: (method: string) => `PROVIDER_CLEARING:${method}`,
  customerRefunds: () => 'CUSTOMER_REFUNDS',
  merchantPayable: (merchantId: string) => `MERCHANT_PAYABLE:${merchantId}`,
  riderPayable: (riderId: string) => `RIDER_PAYABLE:${riderId}`,
  platformCommission: () => 'PLATFORM_COMMISSION',
  adjustments: () => 'ADJUSTMENTS',
} as const;

export interface JournalLine {
  accountId: string;
  /** Debit positive, credit negative. */
  amountMinor: bigint;
}

export interface JournalInput {
  purpose: string;
  sourceType: string;
  /** Unique per purpose: posting the same event twice returns the first journal (§2A.8). */
  sourceEventId: string;
  countryCode: string;
  currency: string;
  orderId?: string | null;
  createdBy?: string | null;
  lines: readonly JournalLine[];
}

/**
 * The append-only ledger (§8.1), minimal version for step 1.7b: balanced
 * journals in one currency, unique per business event, never updated or
 * deleted (database triggers). Step 1.8 adds payment capture, cash custody and
 * balances on top of it.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /** Lines of zero are dropped; the rest must add up to zero. Repeating an event returns the journal already posted; nothing to post returns null. */
  async post(tx: Tx, input: JournalInput): Promise<LedgerJournal | null> {
    const lines = input.lines.filter((l) => l.amountMinor !== 0n);
    if (lines.length === 0) return null;
    const total = lines.reduce((sum, l) => sum + l.amountMinor, 0n);
    if (total !== 0n) throw new Error(`Unbalanced journal ${input.purpose}/${input.sourceEventId}: ${total}`);
    const existing = await tx.ledgerJournal.findUnique({ where: { purpose_sourceEventId: { purpose: input.purpose, sourceEventId: input.sourceEventId } } });
    if (existing) return existing;
    return tx.ledgerJournal.create({
      data: {
        purpose: input.purpose,
        sourceType: input.sourceType,
        sourceEventId: input.sourceEventId,
        countryCode: input.countryCode,
        currency: input.currency,
        orderId: input.orderId ?? null,
        createdBy: input.createdBy ?? null,
        entries: { create: lines.map((l) => ({ accountId: l.accountId, amountMinor: l.amountMinor, currency: input.currency })) },
      },
    });
  }

  /** Journals of one order with their entries, oldest first (admin money view). */
  forOrder(orderId: string) {
    return this.prisma.ledgerJournal.findMany({ where: { orderId }, include: { entries: { orderBy: { amountMinor: 'desc' } } }, orderBy: { createdAt: 'asc' } });
  }
}
