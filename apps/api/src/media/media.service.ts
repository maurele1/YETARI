import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, notFound } from '../common/errors';
import type { MediaAsset } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from '../rules/rules.service';
import { RulesService } from '../rules/rules.service';
import { processPhoto } from './image';
import { MEDIA_STORAGE, type MediaStorage } from './storage';

const WEBP = 'image/webp';

/**
 * Photos for products, variants and store pages (§16.15): validated, EXIF
 * stripped, resized to three WebP sizes in the public bucket. Photos of a
 * store not yet verified wait for moderation and are not shown to customers.
 */
@Injectable()
export class MediaService {
  private readonly log = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly audit: AuditService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  present(m: MediaAsset) {
    return {
      id: m.id,
      status: m.status,
      width: m.width,
      height: m.height,
      urls: { thumb: this.storage.publicUrl(m.keyThumb), medium: this.storage.publicUrl(m.keyMedium), large: this.storage.publicUrl(m.keyLarge) },
      rejectReason: m.rejectReason,
    };
  }

  async upload(storeId: string, body: Buffer, actor: Actor) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId }, select: { id: true, verifiedAt: true } });
    if (!store) throw notFound('STORE_NOT_FOUND');
    const maxBytes = (await this.rules.get('catalogue.photoMaxBytes', {})).value as number;
    const r = await processPhoto(body, maxBytes);
    const id = randomUUID();
    const key = (size: string) => `stores/${storeId}/${id}-${size}.webp`;
    await Promise.all([this.storage.put(key('thumb'), r.thumb, WEBP), this.storage.put(key('medium'), r.medium, WEBP), this.storage.put(key('large'), r.large, WEBP)]);
    try {
      const m = await this.prisma.mediaAsset.create({
        data: {
          id,
          storeId,
          status: store.verifiedAt ? 'APPROVED' : 'PENDING',
          keyThumb: key('thumb'),
          keyMedium: key('medium'),
          keyLarge: key('large'),
          width: r.width,
          height: r.height,
          bytes: r.thumb.length + r.medium.length + r.large.length,
          uploadedBy: actor.id,
        },
      });
      return this.present(m);
    } catch (e) {
      await this.removeFiles([key('thumb'), key('medium'), key('large')]);
      throw e;
    }
  }

  private async removeFiles(keys: string[]) {
    for (const k of keys) await this.storage.remove(k).catch((e: unknown) => this.log.warn(`media cleanup ${k}: ${String(e)}`));
  }

  /** Admin moderation (catalogue.APPROVE): approve, or reject with a reason (rejected photos are never shown). */
  async decide(id: string, approve: boolean, reason: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.mediaAsset.findUnique({ where: { id } });
      if (!m) throw notFound('MEDIA_NOT_FOUND');
      if (m.status !== 'PENDING') throw conflict('ALREADY_DECIDED');
      const updated = await tx.mediaAsset.update({
        where: { id },
        data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedBy: actor.id, reviewedAt: new Date(), rejectReason: approve ? null : reason },
      });
      await this.audit.record({ actorId: actor.id, action: approve ? 'media.approved' : 'media.rejected', targetType: 'media', targetId: id, before: { status: m.status }, after: { status: updated.status }, reason, ip: actor.ip }, tx);
      return this.present(updated);
    });
  }

  pending(take: number, countryCode?: string) {
    return this.prisma.mediaAsset.findMany({
      where: { status: 'PENDING', ...(countryCode ? { store: { merchant: { countryCode } } } : {}) },
      orderBy: { createdAt: 'asc' },
      take,
      include: { store: { select: { id: true, name: true, cityId: true, merchant: { select: { countryCode: true } } } } },
    });
  }

  async storeOf(mediaId: string) {
    const m = await this.prisma.mediaAsset.findUnique({ where: { id: mediaId }, select: { store: { select: { cityId: true, merchant: { select: { countryCode: true } } } } } });
    if (!m) throw notFound('MEDIA_NOT_FOUND');
    return { cityId: m.store.cityId, countryCode: m.store.merchant.countryCode };
  }

  /** Checks a set of media belongs to the store (and is not rejected) before linking it. */
  async assertUsable(storeId: string, ids: string[]) {
    if (ids.length === 0) return;
    const rows = await this.prisma.mediaAsset.findMany({ where: { id: { in: ids } }, select: { id: true, storeId: true, status: true } });
    for (const id of ids) {
      const m = rows.find((r) => r.id === id);
      if (!m || m.storeId !== storeId) throw badRequest('MEDIA_NOT_FOUND', { id });
      if (m.status === 'REJECTED') throw badRequest('MEDIA_REJECTED', { id });
    }
  }
}
