import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { AppError } from '../common/errors';
import type { Order, Prisma } from '../generated/prisma/client';
import { GeoRepository, type LatLng } from '../geo/geo.repository';
import { JobQueueService } from '../infra/job-queue.service';
import { SERVER_ENV } from '../infra/tokens';
import { CapacityService, loadOf } from '../orders/capacity.service';
import { OrderEvents, type OrderChanged } from '../orders/order-events';
import { OrderStateService, type Actor } from '../orders/state/order-state.service';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import type { ScopeContext } from '../rules/scope.service';
import { chooseRider, etaSeconds, type CandidateInput, type RiderStats, type ScoringRules } from './dispatch-scoring';
import { DispatchService } from './dispatch.service';

type Tx = Prisma.TransactionClient;
const QUEUE = 'dispatch';
const SYSTEM: Actor = { type: 'SYSTEM', id: null };
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion
const CANDIDATE_LIMIT = 50; // not-a-rule: riders scored per round (nearest first)
const SWEEP_BATCH = 100; // not-a-rule: orders and offers checked per safety-net sweep
const EXPIRY_SLACK_MS = 5000; // not-a-rule: a delayed expiry job is late after this, then the sweep takes over
export const AUTO_DISPATCH = 'AUTO_DISPATCH';
export const NO_RIDER_FOUND = 'NO_RIDER_FOUND';

/** Order changes after which the automatic dispatcher looks again (never UNASSIGNED: that is the manual queue). */
const TRIGGERS = new Set(['FULFILMENT:PLACED', 'FULFILMENT:MERCHANT_ACCEPTED', 'FULFILMENT:PREPARING', 'FULFILMENT:READY_FOR_PICKUP', 'PAYMENT:SUCCEEDED', 'ASSIGNMENT:EXPIRED', 'ASSIGNMENT:RELEASED']);
const WAITING = ['UNASSIGNED', 'EXPIRED', 'RELEASED'] as const;
/** Store orders wait for the merchant to accept before a rider is sought; parcels go as soon as they are placed. */
const STORE_READY_FOR_DISPATCH = ['MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'];

export type RoundResult = 'OFFERED' | 'NO_RIDER' | 'LATER' | 'NOT_READY' | 'SKIPPED';

interface DispatchRuleValues extends Record<string, unknown> {
  'dispatch.automatic': boolean;
  'dispatch.offerTimeout': number;
  'dispatch.startRadiusMeters': number;
  'dispatch.radiusStepMeters': number;
  'dispatch.maxRadiusMeters': number;
  'dispatch.locationFreshness': number;
  'dispatch.startBeforeReady': number;
  'dispatch.retryInterval': number;
  'dispatch.comparableExtraTime': number;
  'dispatch.comparableExtraBps': number;
  'dispatch.qualityWeight.rating': number;
  'dispatch.qualityWeight.complaints': number;
  'dispatch.qualityWeight.onTime': number;
  'dispatch.qualityWeight.acceptance': number;
  'dispatch.newPartnerJobs': number;
  'dispatch.qualityWindowJobs': number;
  'dispatch.fairnessMaxConsecutive': number;
  'zones.routing.detourFactorBps': number;
  'zones.routing.fallbackSpeedKmh': number;
}
const RULE_KEYS: (keyof DispatchRuleValues & string)[] = [
  'dispatch.automatic',
  'dispatch.offerTimeout',
  'dispatch.startRadiusMeters',
  'dispatch.radiusStepMeters',
  'dispatch.maxRadiusMeters',
  'dispatch.locationFreshness',
  'dispatch.startBeforeReady',
  'dispatch.retryInterval',
  'dispatch.comparableExtraTime',
  'dispatch.comparableExtraBps',
  'dispatch.qualityWeight.rating',
  'dispatch.qualityWeight.complaints',
  'dispatch.qualityWeight.onTime',
  'dispatch.qualityWeight.acceptance',
  'dispatch.newPartnerJobs',
  'dispatch.qualityWindowJobs',
  'dispatch.fairnessMaxConsecutive',
  'zones.routing.detourFactorBps',
  'zones.routing.fallbackSpeedKmh',
];

/** The radii searched in turn: start, start + step, … up to the maximum (§9). */
export function radiusSteps(start: number, step: number, max: number): number[] {
  const out: number[] = [];
  for (let r = Math.min(start, max); r < max && step > 0; r += step) out.push(r);
  out.push(max);
  return [...new Set(out)];
}

/**
 * Automatic dispatch (§9, §16.18). A round looks for eligible riders around
 * the pickup, widening the radius step by step up to the maximum, scores the
 * comparable ones on quality and offers the job to one rider for
 * `dispatch.offerTimeout`. An expired or refused offer starts the next round
 * (riders already asked are skipped). With nobody left, the order goes to the
 * manual queue with an alert and is searched again after
 * `dispatch.retryInterval`. Every offer keeps the candidates, their scores
 * and why the winner was chosen.
 *
 * Rounds and expiries run as BullMQ jobs; a sweep catches any lost job. Each
 * step re-reads the order and only acts on the state it finds, so a repeated
 * or late job does nothing (§2A.8). Accepting stays atomic in DispatchService.
 */
@Injectable()
export class AutoDispatchService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(AutoDispatchService.name);
  private off: Array<() => void> = [];
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly rules: RulesService,
    private readonly state: OrderStateService,
    private readonly dispatch: DispatchService,
    private readonly events: OrderEvents,
    private readonly jobs: JobQueueService,
    private readonly capacity: CapacityService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  onModuleInit() {
    this.jobs.work(QUEUE, (name, data) => this.handle(name, data));
    this.off = [
      this.events.onChanged((e) => this.onOrderChanged(e)),
      this.events.onOffer(async (e) => {
        await this.scheduleExpiry(e.offerId, e.expiresAt);
      }),
    ];
    if (this.env.DISPATCH_SWEEP_SECONDS > 0) {
      this.sweepTimer = setInterval(() => void this.sweep().catch((e: unknown) => this.log.error(`Dispatch sweep failed: ${String(e)}`)), this.env.DISPATCH_SWEEP_SECONDS * MS_PER_SECOND);
      this.sweepTimer.unref();
    }
  }

  onModuleDestroy() {
    for (const f of this.off) f();
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  private async handle(name: string, data: Record<string, unknown>) {
    if (name === 'round') await this.runRound(String(data.orderId));
    if (name === 'expire') await this.expire(String(data.offerId));
  }

  private onOrderChanged(e: OrderChanged) {
    if (TRIGGERS.has(e.change)) void this.schedule(e.orderId, 0, `v${e.version}`);
  }

  /** Queues a round for an order (deduplicated per tag). */
  schedule(orderId: string, delayMs: number, tag: string) {
    return this.jobs.add(QUEUE, 'round', { orderId }, { jobId: `round-${orderId}-${tag}`, delayMs });
  }

  scheduleExpiry(offerId: string, expiresAt: Date) {
    return this.jobs.add(QUEUE, 'expire', { offerId }, { jobId: `expire-${offerId}-${expiresAt.getTime()}`, delayMs: expiresAt.getTime() - Date.now() });
  }

  private scope(o: Pick<Order, 'cityId' | 'pickupZoneId' | 'dropoffZoneId'>): ScopeContext {
    const zoneId = o.pickupZoneId ?? o.dropoffZoneId;
    return zoneId ? { zoneId } : { cityId: o.cityId };
  }

  /** Whether the automatic dispatcher may look for a rider now, and if not, why. */
  private readiness(o: Order): 'READY' | 'SKIPPED' | 'NOT_READY' {
    if (o.fulfilmentMethod !== 'DELIVERY') return 'SKIPPED';
    if (!(WAITING as readonly string[]).includes(o.assignmentStatus)) return 'SKIPPED';
    if (TERMINAL_FULFILMENT.includes(o.fulfilmentStatus) || o.fulfilmentStatus === 'PICKED_UP' || o.fulfilmentStatus === 'CREATED') return 'SKIPPED';
    if (o.storeId && !STORE_READY_FOR_DISPATCH.includes(o.fulfilmentStatus)) return 'NOT_READY';
    if (o.pendingCustomerConfirmation) return 'NOT_READY';
    return 'READY';
  }

  /** One dispatch round for one order. Returns what happened (used by tests and logs). */
  async runRound(orderId: string): Promise<RoundResult> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o) return 'SKIPPED';
    const ready = this.readiness(o);
    if (ready !== 'READY') return ready;
    const r = await this.rules.values<DispatchRuleValues>(RULE_KEYS, this.scope(o));
    if (!r['dispatch.automatic']) return 'SKIPPED';

    // A store order is searched for shortly before it is expected to be ready.
    const lead = r['dispatch.startBeforeReady'] * MS_PER_SECOND;
    if (o.storeId && o.estimatedReadyAt && o.estimatedReadyAt.getTime() - lead > Date.now()) {
      const at = o.estimatedReadyAt.getTime() - lead;
      await this.schedule(o.id, at - Date.now(), `at${at}`);
      return 'LATER';
    }
    const pickup = (o.pickupSnapshot as { location?: LatLng } | null)?.location;
    if (!pickup) return 'NOT_READY';

    const steps = radiusSteps(r['dispatch.startRadiusMeters'], r['dispatch.radiusStepMeters'], r['dispatch.maxRadiusMeters']);
    const vehicleTypes = await this.capacity.vehiclesFor(loadOf(o), this.scope(o));
    const all = await this.geo.dispatchCandidates({
      cityId: o.cityId,
      orderId: o.id,
      pickup,
      radiusMeters: steps[steps.length - 1] as number,
      freshnessSeconds: r['dispatch.locationFreshness'],
      limit: CANDIDATE_LIMIT,
      vehicleTypes,
      equipment: o.equipment,
    });
    const radius = steps.find((s) => all.some((c) => c.distanceMeters <= s));
    if (radius === undefined) return this.noRider(o, r);
    const near = all.filter((c) => c.distanceMeters <= radius);

    const stats = await this.stats(near.map((c) => c.riderId), r['dispatch.qualityWindowJobs']);
    const inputs: CandidateInput[] = near.map((c) => ({
      riderId: c.riderId,
      distanceMeters: Math.round(c.distanceMeters),
      etaSeconds: etaSeconds(c.distanceMeters, r['zones.routing.detourFactorBps'], r['zones.routing.fallbackSpeedKmh']),
      stats: stats.get(c.riderId) as RiderStats,
    }));
    const scoring: ScoringRules = {
      comparableExtraSeconds: r['dispatch.comparableExtraTime'],
      comparableExtraBps: r['dispatch.comparableExtraBps'],
      weights: { rating: r['dispatch.qualityWeight.rating'], complaints: r['dispatch.qualityWeight.complaints'], onTime: r['dispatch.qualityWeight.onTime'], acceptance: r['dispatch.qualityWeight.acceptance'] },
      newPartnerJobs: r['dispatch.newPartnerJobs'],
      fairnessMaxConsecutive: r['dispatch.fairnessMaxConsecutive'],
    };
    const choice = chooseRider(inputs, scoring, await this.recentWinners(o.cityId, scoring.fairnessMaxConsecutive));
    if (!choice) return this.noRider(o, r);

    const expiresAt = new Date(Date.now() + r['dispatch.offerTimeout'] * MS_PER_SECOND);
    const made = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, o.id);
      // Someone (operations, another round) changed the order meanwhile: this round stops.
      if (locked.assignmentVersion !== o.assignmentVersion || this.readiness(locked) !== 'READY') return null;
      let updated: Order;
      try {
        updated = await this.state.transition(o.id, { machine: 'ASSIGNMENT', to: 'OFFERED', actor: SYSTEM, reason: AUTO_DISPATCH }, tx);
      } catch (e) {
        if (e instanceof AppError) return null;
        throw e;
      }
      const offer = await tx.dispatchOffer.create({
        data: {
          orderId: o.id,
          riderId: choice.winner.riderId,
          assignmentVersion: updated.assignmentVersion,
          expiresAt,
          radiusMeters: radius,
          distanceMeters: choice.winner.distanceMeters,
          etaSeconds: choice.winner.etaSeconds,
          scoring: { reason: choice.reason, radiusMeters: radius, rules: scoring, candidates: choice.candidates } as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.order.update({ where: { id: o.id }, data: { dispatchAttemptAt: new Date(), dispatchEscalatedAt: null } });
      return { updated, offer };
    });
    if (!made) return 'SKIPPED';
    this.state.announce(made.updated, 'ASSIGNMENT:OFFERED');
    this.events.offerMade({ offerId: made.offer.id, orderId: o.id, riderId: made.offer.riderId, expiresAt });
    return 'OFFERED';
  }

  /** Nobody left within the maximum radius: manual queue with an alert, then a new search later (§9). */
  private async noRider(o: Order, r: DispatchRuleValues): Promise<RoundResult> {
    const changed = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, o.id);
      if (locked.assignmentVersion !== o.assignmentVersion) return null;
      let updated = locked;
      if (locked.assignmentStatus !== 'UNASSIGNED') updated = await this.state.transition(o.id, { machine: 'ASSIGNMENT', to: 'UNASSIGNED', actor: SYSTEM, reason: NO_RIDER_FOUND }, tx);
      const firstAlert = locked.dispatchEscalatedAt === null;
      await tx.order.update({ where: { id: o.id }, data: { dispatchAttemptAt: new Date(), dispatchEscalatedAt: locked.dispatchEscalatedAt ?? new Date() } });
      return { updated, firstAlert, moved: updated !== locked };
    });
    if (!changed) return 'SKIPPED';
    if (changed.moved) this.state.announce(changed.updated, 'ASSIGNMENT:UNASSIGNED');
    if (changed.firstAlert) this.events.changed({ orderId: o.id, version: changed.updated.version, customerId: o.customerId, storeId: o.storeId, assignedRiderId: null, cityId: o.cityId, change: 'DISPATCH:NO_RIDER' });
    const retry = r['dispatch.retryInterval'] * MS_PER_SECOND;
    await this.schedule(o.id, retry, `retry${Math.floor((Date.now() + retry) / retry)}`);
    return 'NO_RIDER';
  }

  /** An offer's time is up: it times out and the next round starts (through the ASSIGNMENT:EXPIRED change). */
  async expire(offerId: string): Promise<void> {
    const offer = await this.prisma.dispatchOffer.findUnique({ where: { id: offerId } });
    if (!offer || offer.outcome !== 'PENDING') return;
    const left = offer.expiresAt.getTime() - Date.now();
    if (left > 0) {
      await this.scheduleExpiry(offerId, offer.expiresAt);
      return;
    }
    await this.dispatch.timeOut(offer.orderId, offer.assignmentVersion);
  }

  /** Safety net for lost jobs: overdue offers, and orders waiting for a rider with no recent search. */
  async sweep(now = new Date()): Promise<void> {
    const overdue = await this.prisma.dispatchOffer.findMany({ where: { outcome: 'PENDING', expiresAt: { lt: new Date(now.getTime() - EXPIRY_SLACK_MS) } }, select: { id: true }, take: SWEEP_BATCH });
    for (const f of overdue) await this.expire(f.id);
    const waiting = await this.prisma.order.findMany({
      where: { fulfilmentMethod: 'DELIVERY', assignmentStatus: { in: [...WAITING] }, fulfilmentStatus: { in: ['PLACED', ...STORE_READY_FOR_DISPATCH] as never } },
      select: { id: true, cityId: true, pickupZoneId: true, dropoffZoneId: true, dispatchAttemptAt: true },
      orderBy: { dispatchAttemptAt: { sort: 'asc', nulls: 'first' } },
      take: SWEEP_BATCH,
    });
    for (const o of waiting) {
      const retry = ((await this.rules.get('dispatch.retryInterval', this.scope(o))).value as number) * MS_PER_SECOND;
      if (!o.dispatchAttemptAt || now.getTime() - o.dispatchAttemptAt.getTime() >= retry) await this.schedule(o.id, 0, `sweep${Math.floor(now.getTime() / retry)}`);
    }
  }

  /** Recent offer answers and job outcomes per rider (§16.18); ratings and complaints come with their own steps. */
  private async stats(riderIds: string[], window: number): Promise<Map<string, RiderStats>> {
    const out = new Map<string, RiderStats>();
    for (const riderId of riderIds) {
      const [offers, jobs, deliveredJobs] = await Promise.all([
        this.prisma.dispatchOffer.findMany({ where: { riderId, outcome: { in: ['ACCEPTED', 'REJECTED', 'TIMEOUT'] } }, select: { outcome: true }, orderBy: { createdAt: 'desc' }, take: window }),
        this.prisma.order.findMany({ where: { offers: { some: { riderId, outcome: 'ACCEPTED' } }, fulfilmentStatus: { in: ['DELIVERED', 'FAILED'] } }, select: { fulfilmentStatus: true, assignedRiderId: true }, orderBy: { createdAt: 'desc' }, take: window }),
        this.prisma.order.count({ where: { assignedRiderId: riderId, fulfilmentStatus: 'DELIVERED' } }),
      ]);
      out.set(riderId, {
        deliveredJobs,
        offersAnswered: offers.length,
        offersAccepted: offers.filter((f) => f.outcome === 'ACCEPTED').length,
        jobsTaken: jobs.length,
        jobsDelivered: jobs.filter((j) => j.fulfilmentStatus === 'DELIVERED' && j.assignedRiderId === riderId).length,
        ratingAverage: null,
        complaintsPer100: null,
        onTimeRateBps: null,
      });
    }
    return out;
  }

  private async recentWinners(cityId: string, n: number): Promise<string[]> {
    if (n <= 0) return [];
    const rows = await this.prisma.dispatchOffer.findMany({ where: { offeredBy: null, order: { cityId } }, select: { riderId: true }, orderBy: { createdAt: 'desc' }, take: n });
    return rows.map((x) => x.riderId);
  }

  private async lock(tx: Tx, orderId: string): Promise<Order> {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
    return tx.order.findUniqueOrThrow({ where: { id: orderId } });
  }
}
