import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { LiveGateway } from '../live/live.gateway';

export interface OrderChanged {
  orderId: string;
  version: number;
  customerId: string;
  storeId: string | null;
  assignedRiderId: string | null;
  cityId: string;
  /** What changed, e.g. FULFILMENT:READY_FOR_PICKUP, OFFER, HANDOVER. */
  change: string;
}

export interface OfferMade {
  offerId: string;
  orderId: string;
  riderId: string;
  expiresAt: Date;
}

/**
 * After an order change is committed: a small hint on the live channels
 * (`order:<id>`, `store:<id>:orders`, `user:<rider>`), then local listeners
 * (notifications). Hints carry only the id and version: apps refetch from
 * REST, which stays the source of truth (§12.4).
 */
@Injectable()
export class OrderEvents {
  private readonly local = new EventEmitter();
  private readonly log = new Logger(OrderEvents.name);

  constructor(private readonly live: LiveGateway) {}

  onChanged(listener: (e: OrderChanged) => void | Promise<void>): () => void {
    const wrapped = (e: OrderChanged) => {
      Promise.resolve(listener(e)).catch((err: unknown) => this.log.error(`Order listener failed: ${String(err)}`));
    };
    this.local.on('changed', wrapped);
    return () => this.local.off('changed', wrapped);
  }

  changed(e: OrderChanged) {
    const hint = { orderId: e.orderId, version: e.version, change: e.change };
    this.live.emit(`order:${e.orderId}`, 'order.changed', hint);
    if (e.storeId) this.live.emit(`store:${e.storeId}:orders`, 'order.changed', hint);
    if (e.assignedRiderId) this.live.emit(`user:${e.assignedRiderId}`, 'job.changed', hint);
    this.live.emit(`cityorders:${e.cityId}`, 'order.changed', hint);
    this.local.emit('changed', e);
  }

  onOffer(listener: (e: OfferMade) => void | Promise<void>): () => void {
    const wrapped = (e: OfferMade) => {
      Promise.resolve(listener(e)).catch((err: unknown) => this.log.error(`Offer listener failed: ${String(err)}`));
    };
    this.local.on('offer', wrapped);
    return () => this.local.off('offer', wrapped);
  }

  offerMade(e: OfferMade) {
    this.live.emit(`user:${e.riderId}`, 'offer.new', { offerId: e.offerId, orderId: e.orderId, expiresAt: e.expiresAt.toISOString() });
    this.local.emit('offer', e);
  }
}
