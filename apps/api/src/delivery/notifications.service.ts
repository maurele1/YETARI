import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createTranslator, type MessageKey } from '@yetari/i18n';
import { MessagingService } from '../messaging/messaging.service';
import { PUSH_PROVIDER, type PushProvider } from '../messaging/messaging.types';
import { HandoverService } from '../orders/handover.service';
import { OrderEvents, type OfferMade, type OrderChanged } from '../orders/order-events';
import { PrismaService } from '../prisma/prisma.service';

type Audience = 'customer' | 'merchant' | 'rider';
interface Notice {
  audience: Audience;
  title: MessageKey;
  body: MessageKey;
}

/** What each order change tells whom (§12.5: every text in the person's language). */
const NOTICES: Record<string, Notice[]> = {
  'FULFILMENT:PLACED': [{ audience: 'merchant', title: 'notify.merchant.newOrder.title', body: 'notify.merchant.newOrder.body' }],
  'FULFILMENT:MERCHANT_ACCEPTED': [{ audience: 'customer', title: 'notify.order.accepted.title', body: 'notify.order.accepted.body' }],
  'FULFILMENT:READY_FOR_PICKUP': [{ audience: 'customer', title: 'notify.order.ready.title', body: 'notify.order.ready.body' }],
  'FULFILMENT:PICKED_UP': [{ audience: 'customer', title: 'notify.order.onTheWay.title', body: 'notify.order.onTheWay.body' }],
  'FULFILMENT:DELIVERED': [{ audience: 'customer', title: 'notify.order.delivered.title', body: 'notify.order.delivered.body' }],
  'FULFILMENT:COLLECTED': [{ audience: 'customer', title: 'notify.order.collected.title', body: 'notify.order.collected.body' }],
  'FULFILMENT:CANCELLED': [
    { audience: 'customer', title: 'notify.order.cancelled.title', body: 'notify.order.cancelled.body' },
    { audience: 'merchant', title: 'notify.merchant.cancelled.title', body: 'notify.merchant.cancelled.body' },
    { audience: 'rider', title: 'notify.rider.cancelled.title', body: 'notify.rider.cancelled.body' },
  ],
  'FULFILMENT:FAILED': [{ audience: 'customer', title: 'notify.order.failed.title', body: 'notify.order.failed.body' }],
  CHANGE_REQUEST: [{ audience: 'customer', title: 'notify.order.missingItem.title', body: 'notify.order.missingItem.body' }],
  'ASSIGNMENT:RELEASED': [{ audience: 'rider', title: 'notify.rider.released.title', body: 'notify.rider.released.body' }],
  'ARRIVED:DROPOFF': [{ audience: 'customer', title: 'notify.order.riderArrived.title', body: 'notify.order.riderArrived.body' }],
  // Exceptions (§16.27): the customer hears what happens and what they can do; the owner gets the reminder.
  'ISSUE:MERCHANT_REMINDER': [{ audience: 'merchant', title: 'notify.merchant.reminder.title', body: 'notify.merchant.reminder.body' }],
  'ISSUE:NO_RIDER_FOUND': [{ audience: 'customer', title: 'notify.issue.noRider.title', body: 'notify.issue.noRider.body' }],
  'ISSUE:WRONG_ADDRESS': [{ audience: 'customer', title: 'notify.issue.wrongAddress.title', body: 'notify.issue.wrongAddress.body' }],
  'ISSUE:RECIPIENT_UNREACHABLE': [{ audience: 'customer', title: 'notify.issue.unreachable.title', body: 'notify.issue.unreachable.body' }],
  'ISSUE:RECIPIENT_WAIT_OVER': [{ audience: 'rider', title: 'notify.rider.waitOver.title', body: 'notify.rider.waitOver.body' }],
  'ISSUE:HANDOVER_CODE_LOCKED': [{ audience: 'customer', title: 'notify.issue.codeLocked.title', body: 'notify.issue.codeLocked.body' }],
  'ISSUE:PICKUP_NOT_COLLECTED': [{ audience: 'customer', title: 'notify.issue.pickupWaiting.title', body: 'notify.issue.pickupWaiting.body' }],
  'ISSUE:RIDER_INCIDENT': [{ audience: 'customer', title: 'notify.issue.incident.title', body: 'notify.issue.incident.body' }],
  'REFUND:SUCCEEDED': [{ audience: 'customer', title: 'notify.refund.done.title', body: 'notify.refund.done.body' }],
};

/**
 * Push notifications for order changes and offers, plus the SMS that gives a
 * parcel's recipient the delivery code when the rider picks it up (§10.3:
 * the code goes only to the customer or recipient). Push and SMS go through
 * provider interfaces (mock until providers are contracted).
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotificationsService.name);
  private off: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: OrderEvents,
    private readonly messaging: MessagingService,
    private readonly handover: HandoverService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  onModuleInit() {
    this.off = [this.events.onChanged((e) => this.orderChanged(e)), this.events.onOffer((e) => this.offer(e))];
  }

  onModuleDestroy() {
    for (const f of this.off) f();
  }

  async registerDevice(userId: string, token: string, app: string) {
    await this.prisma.pushDevice.upsert({ where: { token }, create: { token, userId, app }, update: { userId, app } });
  }

  async forgetDevice(userId: string, token: string) {
    await this.prisma.pushDevice.deleteMany({ where: { token, userId } });
  }

  private async orderChanged(e: OrderChanged) {
    const notices = NOTICES[e.change] ?? [];
    if (notices.length === 0 && e.change !== 'FULFILMENT:PICKED_UP') return;
    const o = await this.prisma.order.findUnique({ where: { id: e.orderId }, select: { number: true, type: true, customerId: true, storeId: true, merchantId: true, assignedRiderId: true, countryCode: true, dropoffSnapshot: true } });
    if (!o) return;
    for (const n of notices) {
      const users = await this.audience(n.audience, o, e);
      await this.sendPush(users, n, { number: o.number }, { kind: e.change, orderId: e.orderId });
    }
    if (e.change === 'FULFILMENT:PICKED_UP' && o.type === 'PARCEL') await this.smsRecipientCode(e.orderId, o.countryCode, o.number, o.dropoffSnapshot as { contactPhone?: string } | null);
  }

  private async offer(e: OfferMade) {
    const o = await this.prisma.order.findUnique({ where: { id: e.orderId }, select: { number: true } });
    await this.sendPush([e.riderId], { audience: 'rider', title: 'notify.rider.offer.title', body: 'notify.rider.offer.body' }, { number: o?.number ?? '' }, { kind: 'OFFER', orderId: e.orderId, offerId: e.offerId });
  }

  private async audience(a: Audience, o: { customerId: string; storeId: string | null; merchantId: string | null; assignedRiderId: string | null }, e: OrderChanged): Promise<string[]> {
    if (a === 'customer') return [o.customerId];
    if (a === 'rider') return [o.assignedRiderId ?? e.assignedRiderId].filter((x): x is string => Boolean(x));
    if (!o.storeId || !o.merchantId) return [];
    const staff = await this.prisma.membership.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          { role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: o.merchantId },
          { role: 'MERCHANT_STAFF', scopeType: 'STORE', scopeId: o.storeId, permissions: { has: 'ORDERS' } },
        ],
      },
      select: { userId: true },
    });
    return [...new Set(staff.map((m) => m.userId))];
  }

  private async sendPush(userIds: string[], n: Notice, params: Record<string, string>, data: Record<string, string>) {
    if (userIds.length === 0) return;
    const [devices, users] = await Promise.all([
      this.prisma.pushDevice.findMany({ where: { userId: { in: userIds } } }),
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, preferredLanguage: true } }),
    ]);
    const lang = new Map(users.map((u) => [u.id, u.preferredLanguage]));
    for (const d of devices) {
      const t = createTranslator(lang.get(d.userId) ?? 'fr');
      try {
        await this.push.sendPush(d.token, t(n.title, params), t(n.body, params), data);
      } catch (err) {
        this.log.warn(`Push to a device failed: ${String(err)}`);
      }
    }
  }

  /** The recipient is not a Yetari user: the country's default language (§12.8). */
  private async smsRecipientCode(orderId: string, countryCode: string, number: string, dropoff: { contactPhone?: string } | null) {
    if (!dropoff?.contactPhone) return;
    const country = await this.prisma.country.findUnique({ where: { code: countryCode }, select: { defaultLanguage: true } });
    const { code } = await this.handover.reveal(orderId);
    await this.messaging.send('SMS', dropoff.contactPhone, { text: 'sms.parcelCode' }, { code, number }, country?.defaultLanguage ?? 'fr');
  }
}
