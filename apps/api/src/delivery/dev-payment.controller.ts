import { Controller, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { forbidden } from '../common/errors';
import { SERVER_ENV } from '../infra/tokens';
import { OrdersService, presentOrder } from '../orders/orders.service';
import { OrderStateService } from '../orders/state/order-state.service';

const OK = 200; // not-a-rule: HTTP status

/**
 * Development only: simulates a successful mobile-money payment for the
 * caller's own order, so the apps can be tried end to end before the
 * payment aggregator arrives (Phase 2). Answers 404 outside development.
 */
@Controller('v1/dev')
export class DevPaymentController {
  constructor(
    private readonly orders: OrdersService,
    private readonly states: OrderStateService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  @Post('orders/:id/pay')
  @HttpCode(OK)
  async pay(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    if (this.env.APP_ENV !== 'development') throw new NotFoundException();
    const o = await this.orders.get(id);
    if (o.customerId !== p.userId) throw forbidden('FORBIDDEN');
    const system = { type: 'SYSTEM' as const, id: null };
    if (o.paymentStatus === 'UNPAID') await this.states.transition(id, { machine: 'PAYMENT', to: 'PENDING', actor: system, reason: 'dev simulated payment' });
    await this.states.transition(id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: system, reason: 'dev simulated payment' });
    return presentOrder(await this.orders.get(id), { contacts: true });
  }
}
