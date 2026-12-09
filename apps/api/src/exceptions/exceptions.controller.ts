import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { AuditService } from '../audit/audit.service';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, can, hasMembership, type Principal } from '../auth/principal';
import { badRequest, conflict, forbidden, parse } from '../common/errors';
import { DevRefundResultInput, IssueQuery, NoRiderChoiceInput, ReissueCodeInput, ResolveIssueInput, RiderIssueInput } from '../contracts/exceptions-schemas';
import type { OrderIssue } from '../generated/prisma/client';
import { SERVER_ENV } from '../infra/tokens';
import { StockService } from '../catalogue/stock.service';
import { RefundOutcomesService } from '../money/refund-outcomes.service';
import { CancellationService, presentCancellation } from '../orders/cancellation/cancellation.service';
import { HandoverService } from '../orders/handover.service';
import { OrdersService, presentOrder } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { EXCEPTIONS } from './catalogue';
import { ExceptionsService } from './exceptions.service';

const OK = 200; // not-a-rule: HTTP status
const iso = (d: Date | null) => d?.toISOString() ?? null;

function presentIssue(i: OrderIssue & { order: { number: string; fulfilmentStatus: string } }) {
  return {
    id: i.id,
    orderId: i.orderId,
    orderNumber: i.order.number,
    orderStatus: i.order.fulfilmentStatus,
    kind: i.kind,
    status: i.status,
    owner: i.owner,
    dueAt: iso(i.dueAt),
    step: i.step,
    note: i.note,
    data: (i.data as Record<string, unknown> | null) ?? null,
    createdAt: i.createdAt.toISOString(),
    escalatedAt: iso(i.escalatedAt),
    resolvedAt: iso(i.resolvedAt),
    resolution: i.resolution,
  };
}

/** Customer and merchant side of cancellations and exceptions (§16.26, §16.27). */
@Controller('v1/orders')
export class OrderExceptionsController {
  constructor(
    private readonly orders: OrdersService,
    private readonly cancellation: CancellationService,
    private readonly exceptions: ExceptionsService,
    private readonly stock: StockService,
    private readonly prisma: PrismaService,
  ) {}

  /** What cancelling now would cost, shown before the customer confirms (§16.26, §16.31). */
  @Get(':id/cancellation')
  async preview(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    const actor = this.orders.actorFor(p, o, 'CUSTOMER');
    return this.cancellation.preview(o, actor);
  }

  /** No rider found: keep waiting or cancel for free with a full refund (§16.27). */
  @Post(':id/no-rider')
  @HttpCode(OK)
  async noRider(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const o = await this.orders.get(id);
    this.orders.actorFor(p, o, 'CUSTOMER');
    await this.exceptions.noRiderChoice(p.userId, o, parse(NoRiderChoiceInput, body).choice);
    return presentOrder(await this.orders.get(id), { contacts: true });
  }

  /** The merchant has the goods of a failed delivery back (§16.27): tracked stock returns, the issue closes. */
  @Post(':id/return-received')
  @HttpCode(OK)
  async returnReceived(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    const actor = this.orders.actorFor(p, o, 'MERCHANT');
    if (o.fulfilmentStatus !== 'FAILED') throw conflict('TRANSITION_NOT_ALLOWED');
    const open = await this.prisma.orderIssue.findFirst({ where: { orderId: o.id, kind: 'RETURN_TO_MERCHANT', status: { not: 'RESOLVED' } } });
    if (!open) throw conflict('NOTHING_TO_RETURN');
    const units = await this.prisma.$transaction(async (tx) => {
      const n = await this.stock.returnForOrder(tx, o.id, actor.id);
      await tx.orderEvent.create({ data: { orderId: o.id, machine: 'FULFILMENT', actorType: actor.type, actorId: actor.id, fromState: o.fulfilmentStatus, toState: o.fulfilmentStatus, reason: 'RETURN_RECEIVED' } });
      return n;
    });
    await this.exceptions.resolve(o.id, ['RETURN_TO_MERCHANT'], actor.id ?? 'merchant', 'RETURN_RECEIVED');
    return { orderId: o.id, unitsReturned: units };
  }
}

/** Rider reports from the job screen (§16.27). */
@Controller('v1/rider')
export class RiderIssuesController {
  constructor(
    private readonly orders: OrdersService,
    private readonly exceptions: ExceptionsService,
  ) {}

  @Post('jobs/:orderId/issues')
  @HttpCode(OK)
  async report(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string, @Body() body: unknown) {
    if (!hasMembership(p, 'RIDER')) throw forbidden('RIDER_NOT_ELIGIBLE');
    const input = parse(RiderIssueInput, body);
    const o = await this.orders.get(orderId);
    const i = await this.exceptions.riderReport(p.userId, o, input.kind, input.note ?? null);
    return { kind: i.kind, since: i.createdAt.toISOString(), dueAt: iso(i.dueAt), status: i.status };
  }
}

/** The exceptions queue and an order's money trail for the team (§16.27, §8.1, §7.5). */
@Controller('v1/admin')
export class AdminExceptionsController {
  constructor(
    private readonly orders: OrdersService,
    private readonly exceptions: ExceptionsService,
    private readonly handover: HandoverService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('exceptions/catalogue')
  @RequirePermission('orders.VIEW')
  catalogue() {
    return EXCEPTIONS.map((e) => ({ ...e, laterStep: e.laterStep ?? null }));
  }

  @Get('issues')
  @RequirePermission('orders.VIEW')
  async issues(@CurrentPrincipal() p: Principal, @Query() q: unknown) {
    const input = parse(IssueQuery, q);
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: input.city }, select: { countryCode: true } });
    assertCan(p, 'orders.VIEW', { countryCode: city.countryCode, cityId: input.city });
    return (await this.exceptions.list({ cityIds: null, cityId: input.city, status: input.status })).map(presentIssue);
  }

  /** Close an issue with what was done. Refund problems belong to finance; the rest to operations and support. */
  @Post('issues/:id/resolve')
  @HttpCode(OK)
  async resolve(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ResolveIssueInput, body);
    const i = await this.prisma.orderIssue.findUnique({ where: { id }, include: { order: { select: { countryCode: true, cityId: true } } } });
    if (!i) throw new NotFoundException();
    const place = { countryCode: i.order.countryCode, cityId: i.order.cityId };
    const perms = i.kind === 'REFUND_FAILED' ? ['refunds.EDIT', 'finance.EDIT'] : ['orders.EDIT', 'support.EDIT', 'dispatch.EDIT'];
    if (!perms.some((x) => can(p, x, place))) assertCan(p, perms[0] as string, place);
    const before = { status: i.status, owner: i.owner };
    const r = await this.exceptions.resolveById(id, p.userId, input.resolution, null);
    await this.audit.record({ actorId: p.userId, action: 'order.issue_resolved', targetType: 'order', targetId: i.orderId, before, after: { issueId: i.id, kind: i.kind, status: r.status }, reason: input.resolution });
    const full = await this.prisma.orderIssue.findUniqueOrThrow({ where: { id }, include: { order: { select: { number: true, fulfilmentStatus: true } } } });
    return presentIssue(full);
  }

  /** Too many wrong codes (§10.3): after checking who is at the door, support sends the customer a fresh code. */
  @Post('orders/:id/handover-code/reissue')
  @HttpCode(OK)
  async reissue(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ReissueCodeInput, body);
    const o = await this.orders.get(id);
    const place = { countryCode: o.countryCode, cityId: o.cityId };
    if (!can(p, 'support.EDIT', place)) assertCan(p, 'orders.EDIT', place);
    if (o.fulfilmentStatus !== 'PICKED_UP' && o.fulfilmentStatus !== 'READY_FOR_PICKUP') throw conflict('TRANSITION_NOT_ALLOWED');
    await this.handover.reissue(o);
    await this.audit.record({ actorId: p.userId, action: 'order.handover_code_reissued', targetType: 'order', targetId: o.id, before: null, after: null, reason: input.reason });
    await this.exceptions.resolve(o.id, ['HANDOVER_CODE_LOCKED'], p.userId, 'CODE_REISSUED');
    return { orderId: o.id, reissued: true };
  }

  @Get('orders/:id/money')
  async money(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    const place = { countryCode: o.countryCode, cityId: o.cityId };
    if (!['finance.VIEW', 'refunds.VIEW'].some((x) => can(p, x, place))) assertCan(p, 'orders.VIEW', place);
    const [cancellation, refunds, journals] = await Promise.all([
      this.prisma.orderCancellation.findUnique({ where: { orderId: o.id } }),
      this.prisma.refund.findMany({ where: { orderId: o.id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.ledgerJournal.findMany({ where: { orderId: o.id }, include: { entries: { orderBy: { accountId: 'asc' } } }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      cancellation: cancellation ? presentCancellation(cancellation) : null,
      refunds: refunds.map((r) => ({
        id: r.id,
        amount: { amountMinor: r.amountMinor.toString(), currency: r.currency },
        status: r.status,
        reason: r.reason,
        approvedByPolicy: r.approvedByPolicy,
        providerReference: r.providerReference,
        failureReason: r.failureReason,
        createdAt: r.createdAt.toISOString(),
      })),
      journals: journals.map((j) => ({
        id: j.id,
        purpose: j.purpose,
        sourceEventId: j.sourceEventId,
        createdAt: j.createdAt.toISOString(),
        entries: j.entries.map((e) => ({ account: e.accountId, amount: { amountMinor: e.amountMinor.toString(), currency: e.currency } })),
      })),
    };
  }
}

/**
 * Development only: the payment provider's answer to a refund, until refunds
 * are submitted to the aggregator in Phase 2. Answers 404 outside development.
 */
@Controller('v1/dev')
export class DevRefundController {
  constructor(
    private readonly outcomes: RefundOutcomesService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  @Post('refunds/:id/result')
  @HttpCode(OK)
  async result(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    if (this.env.APP_ENV !== 'development') throw new NotFoundException();
    if (p.staff.length === 0) throw forbidden('FORBIDDEN');
    const input = parse(DevRefundResultInput, body);
    const r = input.succeeded
      ? await this.outcomes.complete(id, { succeeded: true, providerReference: input.providerReference ?? `dev-${id}` })
      : await this.outcomes.complete(id, { succeeded: false, failureReason: input.failureReason ?? 'DEV_SIMULATED_FAILURE' });
    if (!r) throw badRequest('REFUND_NOT_FOUND');
    return { id: r.id, status: r.status };
  }
}
