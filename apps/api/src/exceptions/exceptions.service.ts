import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { conflict, forbidden, notFound } from '../common/errors';
import type { Order, OrderIssue, Prisma } from '../generated/prisma/client';
import type { IssueOwner } from '../generated/prisma/enums';
import { JobQueueService } from '../infra/job-queue.service';
import { SERVER_ENV } from '../infra/tokens';
import { REASON } from '../orders/cancellation/policy';
import { OrderEvents, type OrderChanged } from '../orders/order-events';
import { OrderStateService } from '../orders/state/order-state.service';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { exceptionDef, EXCEPTIONS, RIDER_REPORTS, type RiderReport } from './catalogue';

const QUEUE = 'exceptions';
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion
const SWEEP_BATCH = 200; // not-a-rule: rows handled per sweep pass
const SYSTEM = { type: 'SYSTEM' as const, id: null };
/** Issues that outlive the order: money and goods still have to come back. */
const AFTER_END: readonly string[] = ['REFUND_FAILED', 'RETURN_TO_MERCHANT', 'MERCHANT_RELIABILITY'];

interface OpenOptions {
  owner?: IssueOwner;
  dueAt?: Date | null;
  reportedBy?: string | null;
  note?: string | null;
  data?: Record<string, unknown>;
  status?: 'OPEN' | 'ESCALATED' | 'RESOLVED';
  resolution?: string;
}

/**
 * Exceptions on orders (§16.27). Each one is an OrderIssue with an owner and
 * a timer; when the timer runs out the automatic action runs (reminder,
 * escalation, cancellation with the right refund) through BullMQ, with a
 * periodic sweep as a safety net. Watchdogs make sure no order is left
 * without an owner: unpaid orders are cancelled, riders who go silent during a
 * job and orders that stop moving are handed to the team.
 */
@Injectable()
export class ExceptionsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ExceptionsService.name);
  private off: Array<() => void> = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly state: OrderStateService,
    private readonly events: OrderEvents,
    private readonly jobs: JobQueueService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  onModuleInit() {
    this.jobs.work(QUEUE, async (name, data) => {
      if (name === 'due') await this.due(String(data.issueId));
    });
    this.off = [this.events.onChanged((e) => this.onOrderChanged(e))];
    if (this.env.EXCEPTIONS_SWEEP_SECONDS > 0) {
      this.timer = setInterval(() => void this.sweep().catch((e: unknown) => this.log.error(`Exceptions sweep failed: ${String(e)}`)), this.env.EXCEPTIONS_SWEEP_SECONDS * MS_PER_SECOND);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    for (const f of this.off) f();
    if (this.timer) clearInterval(this.timer);
  }

  // ───────────── opening, escalating, resolving ─────────────

  private async seconds(key: string, o: Pick<Order, 'cityId' | 'pickupZoneId'>): Promise<number> {
    return (await this.rules.get(key, o.pickupZoneId ? { zoneId: o.pickupZoneId } : { cityId: o.cityId })).value as number;
  }

  private async timerFor(kind: string, o: Order, from = new Date()): Promise<Date | null> {
    const rule = exceptionDef(kind).timerRule;
    return rule ? new Date(from.getTime() + (await this.seconds(rule, o)) * MS_PER_SECOND) : null;
  }

  /** Opens an issue unless one of that kind is already open on the order; returns the open one. */
  async open(o: Order, kind: string, opts: OpenOptions = {}): Promise<OrderIssue> {
    const def = exceptionDef(kind);
    const current = await this.prisma.orderIssue.findFirst({ where: { orderId: o.id, kind, status: { not: 'RESOLVED' } } });
    if (current) return current;
    const dueAt = opts.dueAt === undefined ? await this.timerFor(kind, o) : opts.dueAt;
    let issue: OrderIssue;
    try {
      issue = await this.prisma.orderIssue.create({
        data: {
          orderId: o.id,
          cityId: o.cityId,
          kind,
          owner: opts.owner ?? def.owner,
          status: opts.status ?? 'OPEN',
          dueAt: opts.status === 'RESOLVED' ? null : dueAt,
          reportedBy: opts.reportedBy ?? null,
          note: opts.note ?? null,
          data: (opts.data ?? undefined) as Prisma.InputJsonValue | undefined,
          ...(opts.status === 'RESOLVED' ? { resolvedAt: new Date(), resolvedBy: 'system', resolution: opts.resolution ?? 'AUTOMATIC' } : {}),
        },
      });
    } catch (e) {
      // Another process opened it at the same moment (one open issue per kind, partial unique index).
      const again = await this.prisma.orderIssue.findFirst({ where: { orderId: o.id, kind, status: { not: 'RESOLVED' } } });
      if (again) return again;
      throw e;
    }
    if (issue.dueAt) await this.schedule(issue);
    if (def.tellsCustomer || kind === 'MERCHANT_NO_RESPONSE') this.state.announce(o, `ISSUE:${kind}`);
    return issue;
  }

  private async schedule(i: Pick<OrderIssue, 'id' | 'dueAt'>) {
    if (!i.dueAt) return;
    await this.jobs.add(QUEUE, 'due', { issueId: i.id }, { jobId: `due-${i.id}-${i.dueAt.getTime()}`, delayMs: i.dueAt.getTime() - Date.now() });
  }

  private async update(i: OrderIssue, data: Prisma.OrderIssueUpdateInput): Promise<OrderIssue> {
    const next = await this.prisma.orderIssue.update({ where: { id: i.id }, data });
    if (next.dueAt && next.status !== 'RESOLVED') await this.schedule(next);
    return next;
  }

  private escalate(i: OrderIssue, to: IssueOwner | null, data: Prisma.OrderIssueUpdateInput = {}) {
    return this.update(i, { status: 'ESCALATED', escalatedAt: new Date(), owner: to ?? i.owner, dueAt: null, ...data });
  }

  /** Resolves the open issues of these kinds on the order (all kinds when none given). */
  async resolve(orderId: string, kinds: readonly string[] | null, by: string, resolution: string, except: readonly string[] = []): Promise<number> {
    const r = await this.prisma.orderIssue.updateMany({
      where: { orderId, status: { not: 'RESOLVED' }, ...(kinds ? { kind: { in: [...kinds] } } : {}), ...(except.length ? { NOT: { kind: { in: [...except] } } } : {}) },
      data: { status: 'RESOLVED', resolvedAt: new Date(), resolvedBy: by, resolution, dueAt: null },
    });
    return r.count;
  }

  /** Staff close an issue with what they did (§16.27 escalation outcome). */
  async resolveById(issueId: string, staffId: string, resolution: string, allowedCityIds: readonly string[] | null): Promise<OrderIssue> {
    const i = await this.prisma.orderIssue.findUnique({ where: { id: issueId } });
    if (!i || (allowedCityIds && !allowedCityIds.includes(i.cityId))) throw notFound('ISSUE_NOT_FOUND');
    if (i.status === 'RESOLVED') return i;
    return this.prisma.orderIssue.update({ where: { id: i.id }, data: { status: 'RESOLVED', resolvedAt: new Date(), resolvedBy: staffId, resolution, dueAt: null } });
  }

  // ───────────── timers ─────────────

  /** The automatic action when an issue's timer runs out. Idempotent: re-reads the issue and the order. */
  async due(issueId: string, now = new Date()): Promise<void> {
    const i = await this.prisma.orderIssue.findUnique({ where: { id: issueId } });
    if (!i || i.status === 'RESOLVED' || !i.dueAt || i.dueAt.getTime() > now.getTime()) return;
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: i.orderId } });
    const def = exceptionDef(i.kind);
    switch (i.kind) {
      case 'MERCHANT_NO_RESPONSE': {
        if (o.fulfilmentStatus !== 'PLACED') {
          await this.resolve(o.id, [i.kind], 'system', 'ANSWERED');
          return;
        }
        if (i.step === 0) {
          // Reminder to the store and a call alert to the team; cancellation follows at the acceptance timeout.
          const timeout = await this.seconds('orders.merchantAcceptanceTimeout', o);
          const cancelAt = new Date(Math.max(i.createdAt.getTime() + timeout * MS_PER_SECOND, now.getTime()));
          await this.update(i, { step: 1, status: 'ESCALATED', escalatedAt: now, owner: 'OPS', dueAt: cancelAt });
          this.state.announce(o, 'ISSUE:MERCHANT_REMINDER');
          return;
        }
        await this.cancel(o, REASON.MERCHANT_ACCEPTANCE_TIMEOUT);
        await this.resolve(o.id, [i.kind], 'system', 'AUTO_CANCELLED');
        return;
      }
      case 'PICKUP_NOT_COLLECTED':
        if (o.fulfilmentStatus === 'READY_FOR_PICKUP') await this.cancel(o, REASON.PICKUP_NO_SHOW);
        await this.resolve(o.id, [i.kind], 'system', o.fulfilmentStatus === 'READY_FOR_PICKUP' ? 'NO_SHOW_CANCELLED' : 'COLLECTED');
        return;
      case 'RECIPIENT_UNREACHABLE':
        // The wait is over: the rider may now mark the delivery failed, and the team is alerted.
        await this.escalate(i, def.escalatesTo);
        this.state.announce(o, 'ISSUE:RECIPIENT_WAIT_OVER');
        return;
      default:
        await this.escalate(i, def.escalatesTo);
    }
  }

  private async cancel(o: Order, code: string) {
    try {
      await this.state.transition(o.id, { machine: 'FULFILMENT', to: 'CANCELLED', actor: SYSTEM, reason: code, reasonCode: code });
    } catch (e) {
      this.log.warn(`Automatic cancellation ${code} of ${o.id} refused: ${String(e)}`);
    }
  }

  // ───────────── reacting to order changes ─────────────

  private async onOrderChanged(e: OrderChanged) {
    if (e.change.startsWith('ISSUE:')) return;
    const o = await this.prisma.order.findUnique({ where: { id: e.orderId } });
    if (!o) return;
    // Any movement means the order is not stuck any more.
    await this.resolve(o.id, ['STUCK_ORDER'], 'system', 'ORDER_MOVED');
    switch (e.change) {
      case 'FULFILMENT:PLACED':
      case 'PAYMENT:SUCCEEDED':
        // Placed directly (pay on site) or by the payment's cascade: the merchant's clock starts.
        if (o.type !== 'PARCEL' && o.fulfilmentStatus === 'PLACED') await this.open(o, 'MERCHANT_NO_RESPONSE');
        break;
      case 'FULFILMENT:MERCHANT_ACCEPTED':
        await this.resolve(o.id, ['MERCHANT_NO_RESPONSE'], 'system', 'ACCEPTED');
        break;
      case 'FULFILMENT:READY_FOR_PICKUP':
        if (o.fulfilmentMethod === 'PICKUP') await this.open(o, 'PICKUP_NOT_COLLECTED');
        break;
      case 'DISPATCH:NO_RIDER':
        await this.open(o, 'NO_RIDER_FOUND');
        break;
      case 'ASSIGNMENT:ASSIGNED':
        await this.resolve(o.id, ['NO_RIDER_FOUND', 'PARTNER_OFFLINE'], 'system', 'RIDER_ASSIGNED');
        break;
      case 'HANDOVER:LOCKED':
        await this.open(o, 'HANDOVER_CODE_LOCKED', { dueAt: null });
        break;
      case 'REFUND:FAILED':
        await this.open(o, 'REFUND_FAILED');
        break;
      case 'FULFILMENT:CANCELLED':
        await this.afterCancellation(o);
        break;
      case 'FULFILMENT:FAILED':
        await this.resolve(o.id, null, 'system', 'ORDER_FAILED', AFTER_END);
        // Goods that can travel back go back (§16.27); meals do not.
        if (o.type !== 'FOOD') await this.open(o, 'RETURN_TO_MERCHANT', { owner: 'RIDER' });
        break;
      default:
        if (e.change === 'FULFILMENT:DELIVERED' || e.change === 'FULFILMENT:COLLECTED') await this.resolve(o.id, null, 'system', 'ORDER_COMPLETED', AFTER_END);
    }
  }

  private async afterCancellation(o: Order) {
    await this.resolve(o.id, null, 'system', 'ORDER_CANCELLED', AFTER_END);
    const c = await this.prisma.orderCancellation.findUnique({ where: { orderId: o.id } });
    if (!c || c.actorType !== 'MERCHANT' || c.fault !== 'MERCHANT') return;
    // The customer is told, refunded in full (policy) and offered similar stores; the store's reliability is watched.
    await this.open(o, c.stage === 'BEFORE_ACCEPTANCE' ? 'MERCHANT_REJECTED' : 'STORE_PROBLEM', { status: 'RESOLVED', resolution: 'FULL_REFUND', note: c.reason });
    if (!o.storeId) return;
    const window = await this.seconds('exceptions.merchantRejectionsWindow', o);
    const limit = (await this.rules.get('exceptions.merchantRejectionsFlag', { cityId: o.cityId })).value as number;
    const since = new Date(Date.now() - window * MS_PER_SECOND);
    const count = await this.prisma.orderCancellation.count({ where: { fault: 'MERCHANT', actorType: 'MERCHANT', createdAt: { gte: since }, order: { storeId: o.storeId } } });
    const alreadyOpen = await this.prisma.orderIssue.count({ where: { kind: 'MERCHANT_RELIABILITY', status: { not: 'RESOLVED' }, order: { storeId: o.storeId } } });
    if (count >= limit && alreadyOpen === 0) await this.open(o, 'MERCHANT_RELIABILITY', { data: { storeId: o.storeId, rejections: count, sinceSeconds: window } });
  }

  // ───────────── reports and choices ─────────────

  /** The rider reports a problem from the job screen (§16.27). */
  async riderReport(riderId: string, o: Order, kind: RiderReport, note: string | null): Promise<OrderIssue> {
    if (o.assignedRiderId !== riderId || o.assignmentStatus !== 'ASSIGNED') throw forbidden('ACTOR_NOT_ALLOWED');
    if (TERMINAL_FULFILMENT.includes(o.fulfilmentStatus)) throw conflict('ORDER_FINISHED');
    if ((kind === 'RECIPIENT_UNREACHABLE' || kind === 'WRONG_ADDRESS') && o.fulfilmentStatus !== 'PICKED_UP') throw conflict('NOT_ON_THE_WAY');
    // An incident pauses the job: the team reassigns or cancels with a full refund; the rider is not penalised.
    return this.open(o, kind, { reportedBy: riderId, note, owner: kind === 'RIDER_INCIDENT' ? 'OPS' : undefined, status: kind === 'RIDER_INCIDENT' ? 'ESCALATED' : 'OPEN' });
  }

  /** The rider's own reports on a job, open ones first (§16.27). */
  async riderView(orderId: string): Promise<Array<{ kind: string; status: 'OPEN' | 'ESCALATED' | 'RESOLVED'; dueAt: string | null }>> {
    const rows = await this.prisma.orderIssue.findMany({ where: { orderId, kind: { in: [...RIDER_REPORTS] }, status: { not: 'RESOLVED' } }, orderBy: { createdAt: 'asc' } });
    return rows.map((i) => ({ kind: i.kind, status: i.status, dueAt: i.dueAt?.toISOString() ?? null }));
  }

  /** Unreachable recipient: the rider can mark the delivery failed only after waiting (§16.27). */
  async assertWaitOver(orderId: string, now = new Date()): Promise<void> {
    const i = await this.prisma.orderIssue.findFirst({ where: { orderId, kind: 'RECIPIENT_UNREACHABLE' }, orderBy: { createdAt: 'desc' } });
    if (!i) throw conflict('WAIT_AT_DOOR_FIRST');
    if (i.status === 'OPEN' && i.dueAt && i.dueAt.getTime() > now.getTime()) throw conflict('WAIT_AT_DOOR_FIRST', { until: i.dueAt.toISOString() });
  }

  /** No rider found: the customer waits or cancels for free with a full refund (§16.27). */
  async noRiderChoice(customerId: string, o: Order, choice: 'WAIT' | 'CANCEL'): Promise<void> {
    if (o.customerId !== customerId) throw notFound('ORDER_NOT_FOUND');
    const i = await this.prisma.orderIssue.findFirst({ where: { orderId: o.id, kind: 'NO_RIDER_FOUND', status: { not: 'RESOLVED' } } });
    if (!i) throw conflict('NO_RIDER_ALERT_CLOSED');
    if (choice === 'WAIT') {
      await this.prisma.orderIssue.update({ where: { id: i.id }, data: { data: { ...((i.data as Record<string, unknown>) ?? {}), customerChoice: 'WAIT', choiceAt: new Date().toISOString() } } });
      return;
    }
    await this.state.transition(o.id, { machine: 'FULFILMENT', to: 'CANCELLED', actor: { type: 'CUSTOMER', id: customerId }, reason: REASON.NO_RIDER_FOUND, reasonCode: REASON.NO_RIDER_FOUND });
  }

  /** Customer-facing view: the open issue the customer should know about, if any. */
  async customerIssue(orderId: string): Promise<{ kind: string; since: string; data: Record<string, unknown> | null } | null> {
    const kinds = EXCEPTIONS.filter((d) => d.tellsCustomer).map((d) => d.kind);
    const i = await this.prisma.orderIssue.findFirst({ where: { orderId, status: { not: 'RESOLVED' }, kind: { in: kinds } }, orderBy: { createdAt: 'desc' } });
    return i ? { kind: i.kind, since: i.createdAt.toISOString(), data: (i.data as Record<string, unknown> | null) ?? null } : null;
  }

  // ───────────── watchdogs ─────────────

  /** Safety net and watchdogs; also run directly by tests. */
  async sweep(now = new Date()): Promise<{ due: number; unpaid: number; offline: number; stuck: number }> {
    const overdue = await this.prisma.orderIssue.findMany({ where: { status: { not: 'RESOLVED' }, dueAt: { lte: now } }, select: { id: true }, take: SWEEP_BATCH });
    for (const i of overdue) await this.due(i.id, now);
    return { due: overdue.length, unpaid: await this.cancelUnpaid(now), offline: await this.watchOffline(now), stuck: await this.watchStuck(now) };
  }

  private async perCity<T extends { cityId: string; pickupZoneId: string | null }>(rows: T[], key: string, fn: (row: T, seconds: number) => Promise<boolean>): Promise<number> {
    let n = 0;
    const cache = new Map<string, number>();
    for (const r of rows) {
      const k = r.pickupZoneId ?? r.cityId;
      if (!cache.has(k)) cache.set(k, await this.seconds(key, r));
      if (await fn(r, cache.get(k) as number)) n += 1;
    }
    return n;
  }

  private async cancelUnpaid(now: Date): Promise<number> {
    const rows = await this.prisma.order.findMany({ where: { fulfilmentStatus: 'CREATED' }, orderBy: { createdAt: 'asc' }, take: SWEEP_BATCH });
    return this.perCity(rows, 'orders.unpaidAutoCancel', async (o, s) => {
      if (now.getTime() - o.createdAt.getTime() < s * MS_PER_SECOND) return false;
      await this.cancel(o, REASON.UNPAID_TIMEOUT);
      return true;
    });
  }

  private async watchOffline(now: Date): Promise<number> {
    const rows = await this.prisma.order.findMany({
      where: { assignmentStatus: 'ASSIGNED', assignedRiderId: { not: null }, fulfilmentStatus: { notIn: [...TERMINAL_FULFILMENT] } },
      take: SWEEP_BATCH,
    });
    const presences = new Map((await this.prisma.riderPresence.findMany({ where: { userId: { in: rows.map((r) => r.assignedRiderId as string) } } })).map((p) => [p.userId, p]));
    return this.perCity(rows, 'exceptions.partnerOfflineAfter', async (o, s) => {
      const at = presences.get(o.assignedRiderId as string)?.locationAt ?? null;
      const silent = !at || now.getTime() - at.getTime() > s * MS_PER_SECOND;
      if (!silent) {
        await this.resolve(o.id, ['PARTNER_OFFLINE'], 'system', 'BACK_ONLINE');
        return false;
      }
      await this.open(o, 'PARTNER_OFFLINE', { dueAt: null, data: { lastLocationAt: at?.toISOString() ?? null } });
      return true;
    });
  }

  private async watchStuck(now: Date): Promise<number> {
    const rows = await this.prisma.order.findMany({
      where: { fulfilmentStatus: { notIn: [...TERMINAL_FULFILMENT, 'CREATED'] }, issues: { none: { status: { not: 'RESOLVED' } } } },
      orderBy: { updatedAt: 'asc' },
      take: SWEEP_BATCH,
    });
    return this.perCity(rows, 'exceptions.stuckOrderAfter', async (o, s) => {
      if (now.getTime() - o.updatedAt.getTime() < s * MS_PER_SECOND) return false;
      await this.open(o, 'STUCK_ORDER', { dueAt: null, data: { status: o.fulfilmentStatus, since: o.updatedAt.toISOString() } });
      return true;
    });
  }

  // ───────────── admin ─────────────

  list(q: { cityIds: readonly string[] | null; status: 'open' | 'all'; cityId?: string }) {
    return this.prisma.orderIssue.findMany({
      where: {
        ...(q.status === 'open' ? { status: { not: 'RESOLVED' } } : {}),
        ...(q.cityId ? { cityId: q.cityId } : {}),
        ...(q.cityIds ? { cityId: { in: [...q.cityIds] } } : {}),
      },
      include: { order: { select: { number: true, fulfilmentStatus: true, type: true, storeId: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: SWEEP_BATCH,
    });
  }
}
