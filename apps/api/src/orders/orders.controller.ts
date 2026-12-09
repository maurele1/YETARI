import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AddressesService } from '../addresses/addresses.service';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, type Principal } from '../auth/principal';
import { forbidden, parse } from '../common/errors';
import { AddressCheckInput, AddressInput, AddressUpdate, AgeCheckInput, ChangeAnswerInput, CreateOrder, MissingItemInput, OrderListQuery, QuoteRequest, TransitionInput } from '../contracts/schemas';
import { ChangeRequestsService } from './change-requests.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertIdempotencyKey } from './idempotency.service';
import { orderInclude, OrdersService, presentOrder } from './orders.service';
import { QuoteService } from './quote.service';

const NO_CONTENT = 204; // not-a-rule: HTTP status

/** Saved addresses (§12.1). */
@Controller('v1/me/addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  list(@CurrentPrincipal() p: Principal) {
    return this.addresses.list(p.userId);
  }

  @Post()
  create(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    return this.addresses.create(p.userId, parse(AddressInput, body));
  }

  @Patch(':id')
  update(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.addresses.update(p.userId, id, parse(AddressUpdate, body));
  }

  @Delete(':id')
  @HttpCode(NO_CONTENT)
  async remove(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.addresses.archive(p.userId, id);
  }
}

/** Zone check while the customer places the pin: out-of-zone and low-accuracy feedback (§12.1). */
@Controller('v1/addresses')
export class AddressCheckController {
  constructor(private readonly addresses: AddressesService) {}

  @Post('check')
  @HttpCode(200) // not-a-rule: HTTP status
  check(@Body() body: unknown) {
    return this.addresses.check(parse(AddressCheckInput, body));
  }
}

@Controller('v1/quotes')
export class QuotesController {
  constructor(private readonly quotes: QuoteService) {}

  @Post()
  async create(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    return this.quotes.present(await this.quotes.create(p.userId, parse(QuoteRequest, body)));
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.quotes.present(await this.quotes.getOwned(p.userId, id));
  }
}

@Controller('v1/orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly changes: ChangeRequestsService,
  ) {}

  /** Order from a valid quote; `Idempotency-Key` header required (§6). Retries return the same order. */
  @Post()
  async create(@CurrentPrincipal() p: Principal, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const k = assertIdempotencyKey(key);
    const input = parse(CreateOrder, body);
    const r = await this.orders.createFromQuote(p.userId, input.quoteId, k);
    res.status(r.status);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.body;
  }

  @Get()
  list(@CurrentPrincipal() p: Principal, @Query() q: unknown) {
    return this.orders.listForCustomer(p.userId, parse(OrderListQuery, q));
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    if (!this.orders.canView(p, o)) throw forbidden('FORBIDDEN');
    return presentOrder(o, { contacts: o.customerId === p.userId });
  }

  @Get(':id/events')
  async events(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    if (!this.orders.canView(p, o)) throw forbidden('FORBIDDEN');
    return (await this.orders.events(id)).map((e) => ({
      id: e.id,
      machine: e.machine,
      actorType: e.actorType,
      fromState: e.fromState,
      toState: e.toState,
      reason: e.reason,
      createdAt: e.createdAt.toISOString(),
    }));
  }

  /** One state change, by a caller acting as customer, merchant, pharmacist, rider or support (§5). */
  @Post(':id/transitions')
  @HttpCode(200) // not-a-rule: HTTP status
  async transition(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(TransitionInput, body);
    const o = await this.orders.get(id);
    const actor = this.orders.actorFor(p, o, input.as);
    await this.orders.transitionAs(o.id, { machine: input.machine, to: input.to, actor, reason: input.reason ?? null, expectedVersion: input.version, prepMinutes: input.prepMinutes, reasonCode: input.reasonCode ?? null, fault: input.fault ?? null, waiveFee: input.waiveFee });
    return presentOrder(await this.orders.get(id));
  }

  /** Merchant: an item is missing; optionally propose a substitute from the store (§16.15). */
  @Post(':id/missing-items')
  async missingItem(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const o = await this.orders.get(id);
    const actor = this.orders.actorFor(p, o, 'MERCHANT');
    return this.changes.markMissing(o, parse(MissingItemInput, body), actor);
  }

  /** Customer: accept the substitute, remove the item or cancel the order. */
  @Post(':id/change-requests/:crId/answer')
  @HttpCode(200) // not-a-rule: HTTP status
  async answer(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Param('crId', new ParseUUIDPipe()) crId: string, @Body() body: unknown) {
    const o = await this.orders.get(id);
    this.orders.actorFor(p, o, 'CUSTOMER');
    await this.changes.answer(o, crId, parse(ChangeAnswerInput, body).choice, p.userId);
    return presentOrder(await this.orders.get(id), { contacts: true });
  }

  @Post(':id/age-check')
  @HttpCode(200) // not-a-rule: HTTP status
  async ageCheck(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(AgeCheckInput, body);
    return presentOrder(await this.orders.ageCheck(p, id, input.result, input.as));
  }
}

/** Admin order list per city (orders.VIEW in scope). */
@Controller('v1/admin/orders')
@RequirePermission('orders.VIEW')
export class AdminOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  @Get()
  async list(@CurrentPrincipal() p: Principal, @Query('city', new ParseUUIDPipe()) cityId: string) {
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: cityId }, select: { countryCode: true } });
    assertCan(p, 'orders.VIEW', { countryCode: city.countryCode, cityId });
    const rows = await this.prisma.order.findMany({ where: { cityId }, include: orderInclude, orderBy: { createdAt: 'desc' }, take: 100 }); // not-a-rule: admin page size
    return rows.map((o) => presentOrder(o));
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    assertCan(p, 'orders.VIEW', { countryCode: o.countryCode, cityId: o.cityId });
    return { order: presentOrder(o), events: await this.orders.events(id), pricing: o.pricing };
  }
}
