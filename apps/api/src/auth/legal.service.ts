import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict } from '../common/errors';
import type { LegalDocumentKind } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const legalAcceptanceSchema = z.array(
  z.object({ kind: z.enum(['TERMS', 'PRIVACY', 'STAFF_CONFIDENTIALITY']), version: z.string().min(1).max(40) }),
);
export type LegalAcceptanceInput = z.infer<typeof legalAcceptanceSchema>;

const CACHE_MS = 30_000; // not-a-rule: in-memory cache of published versions

interface CurrentDoc {
  id: string;
  kind: LegalDocumentKind;
  version: string;
}

/**
 * Versioned Terms, Privacy Policy and staff confidentiality terms (§16.13).
 * Acceptance (version + time + IP) is recorded at sign-up and again whenever a
 * new version is published; until then the API answers LEGAL_ACCEPTANCE_REQUIRED.
 */
@Injectable()
export class LegalService {
  private cache: { at: number; docs: CurrentDoc[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  requiredKinds(isStaff: boolean): LegalDocumentKind[] {
    return isStaff ? ['TERMS', 'PRIVACY', 'STAFF_CONFIDENTIALITY'] : ['TERMS', 'PRIVACY'];
  }

  async current(): Promise<CurrentDoc[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.docs;
    const rows = await this.prisma.legalDocument.findMany({
      where: { publishedAt: { lte: new Date() } },
      orderBy: { publishedAt: 'desc' },
      select: { id: true, kind: true, version: true },
    });
    const docs: CurrentDoc[] = [];
    for (const r of rows) if (!docs.some((d) => d.kind === r.kind)) docs.push(r);
    this.cache = { at: Date.now(), docs };
    return docs;
  }

  invalidate() {
    this.cache = null;
  }

  async currentTexts(kinds: LegalDocumentKind[]) {
    const ids = (await this.current()).filter((d) => kinds.includes(d.kind)).map((d) => d.id);
    return this.prisma.legalDocument.findMany({ where: { id: { in: ids } }, orderBy: { kind: 'asc' } });
  }

  /** `kind@version` of each required document the user has not accepted yet. */
  async pending(userId: string, isStaff: boolean): Promise<string[]> {
    const required = (await this.current()).filter((d) => this.requiredKinds(isStaff).includes(d.kind));
    if (required.length === 0) return [];
    const accepted = await this.prisma.legalAcceptance.findMany({
      where: { userId, documentId: { in: required.map((d) => d.id) } },
      select: { documentId: true },
    });
    const done = new Set(accepted.map((a) => a.documentId));
    return required.filter((d) => !done.has(d.id)).map((d) => `${d.kind}@${d.version}`);
  }

  /** Checks that `accepted` covers every current required document (before creating an account). */
  async assertCovers(accepted: LegalAcceptanceInput, isStaff: boolean): Promise<void> {
    const required = (await this.current()).filter((d) => this.requiredKinds(isStaff).includes(d.kind));
    const missing = required.filter((d) => !accepted.some((a) => a.kind === d.kind && a.version === d.version));
    if (missing.length > 0) {
      throw conflict('TERMS_ACCEPTANCE_REQUIRED', { required: required.map((d) => ({ kind: d.kind, version: d.version })) });
    }
  }

  async accept(userId: string, accepted: LegalAcceptanceInput, ip: string | null, tx: Pick<PrismaService, 'legalAcceptance'> = this.prisma) {
    const current = await this.current();
    const docs = accepted.map((a) => {
      const doc = current.find((d) => d.kind === a.kind && d.version === a.version);
      if (!doc) throw badRequest('TERMS_ACCEPTANCE_REQUIRED', { kind: a.kind });
      return doc;
    });
    await tx.legalAcceptance.createMany({
      data: docs.map((d) => ({ userId, documentId: d.id, ip })),
      skipDuplicates: true,
    });
  }

  async publish(
    input: { kind: LegalDocumentKind; version: string; titleFr: string; titleEn: string; bodyFr: string; bodyEn: string; publishedAt?: Date },
    actor: { id: string; ip: string | null },
    reason: string,
  ) {
    const doc = await this.prisma.$transaction(async (tx) => {
      const created = await tx.legalDocument.create({ data: { ...input, publishedAt: input.publishedAt ?? new Date() } });
      await this.audit.record(
        { actorId: actor.id, action: 'legal.publish', targetType: 'legal', targetId: `${input.kind}@${input.version}`, after: { kind: input.kind, version: input.version, publishedAt: created.publishedAt }, reason, ip: actor.ip },
        tx,
      );
      return created;
    });
    this.invalidate();
    return doc;
  }
}
