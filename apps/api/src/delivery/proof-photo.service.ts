import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { notFound } from '../common/errors';
import type { Order } from '../generated/prisma/client';
import { processPhoto } from '../media/image';
import { PRIVATE_STORAGE, type PrivateStorage } from '../media/storage';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

/**
 * Proof-of-delivery photo (§16.9): optional unless the Rules center requires
 * it for the order type. Stored privately (§10.4) as a compressed WebP without
 * EXIF; only the order's customer, its rider and staff with orders.VIEW can
 * read it, through the API.
 */
@Injectable()
export class ProofPhotoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    @Inject(PRIVATE_STORAGE) private readonly storage: PrivateStorage,
  ) {}

  async save(o: Order, body: Buffer, riderId: string): Promise<void> {
    const maxBytes = (await this.rules.get('catalogue.photoMaxBytes', {})).value as number;
    const photo = await processPhoto(body, maxBytes);
    const key = `proofs/${o.id}/${randomUUID()}.webp`;
    await this.storage.put(key, photo.large, 'image/webp');
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: o.id }, data: { proofPhotoKey: key, version: { increment: 1 } } });
      await tx.orderEvent.create({ data: { orderId: o.id, machine: 'FULFILMENT', actorType: 'RIDER', actorId: riderId, fromState: o.fulfilmentStatus, toState: o.fulfilmentStatus, reason: 'PROOF_PHOTO_ADDED' } });
    });
  }

  async read(o: Pick<Order, 'proofPhotoKey'>): Promise<Buffer> {
    if (!o.proofPhotoKey) throw notFound('PROOF_PHOTO_NOT_FOUND');
    const file = await this.storage.get(o.proofPhotoKey);
    if (!file) throw notFound('PROOF_PHOTO_NOT_FOUND');
    return file;
  }
}
