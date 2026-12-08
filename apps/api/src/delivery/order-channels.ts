import { Injectable, type OnModuleInit } from '@nestjs/common';
import { can, canActOnStore } from '../auth/principal';
import { LiveGateway } from '../live/live.gateway';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Live order channels (§2A.2: every subscription is checked on the server):
 * `order:<id>` for whoever may read the order, `store:<id>:orders` for the
 * store's staff with ORDERS, `cityorders:<cityId>` for staff with orders.VIEW.
 * Messages are hints (id + version); apps refetch from REST (§12.4).
 */
@Injectable()
export class OrderChannels implements OnModuleInit {
  constructor(
    private readonly live: LiveGateway,
    private readonly orders: OrdersService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    this.live.registerChannel('order', async (p, [id, ...rest]) => {
      if (!id || !UUID.test(id) || rest.length > 0) return false;
      const o = await this.prisma.order.findUnique({ where: { id } });
      return o !== null && this.orders.canView(p, o);
    });
    this.live.registerChannel('store', async (p, [id, what, ...rest]) => {
      if (!id || !UUID.test(id) || what !== 'orders' || rest.length > 0) return false;
      const s = await this.prisma.store.findUnique({ where: { id }, select: { merchantId: true, cityId: true, merchant: { select: { countryCode: true } } } });
      return s !== null && (canActOnStore(p, s.merchantId, id, 'ORDERS') || can(p, 'orders.VIEW', { countryCode: s.merchant.countryCode, cityId: s.cityId }));
    });
    this.live.registerChannel('cityorders', async (p, [cityId, ...rest]) => {
      if (!cityId || !UUID.test(cityId) || rest.length > 0) return false;
      const c = await this.prisma.city.findUnique({ where: { id: cityId }, select: { countryCode: true } });
      return c !== null && can(p, 'orders.VIEW', { countryCode: c.countryCode, cityId });
    });
  }
}
