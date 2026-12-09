import { roundHalfUp } from '@yetari/money';
import type { CancellationStage, Fault, FulfilmentStatus, OrderType } from '../../generated/prisma/enums';
import type { ActorType } from '../state/transitions';

/**
 * Cancellation and failure rules by stage and actor (§16.26), as a pure
 * function: the order's stage, who acts, why, and the configured fees give
 * the fault, the fee, the refund, the compensations and whether stock was
 * consumed. Prices come from the Pricing center (`cancellation.fees`), timers
 * from the Rules center; nothing here is a business number.
 */

export const BPS = 10_000n; // not-a-rule: basis-point denominator

/** Reasons the system or a person gives with a code; free text goes in `reason`. */
export const REASON = {
  MERCHANT_ACCEPTANCE_TIMEOUT: 'MERCHANT_ACCEPTANCE_TIMEOUT',
  PICKUP_NO_SHOW: 'PICKUP_NO_SHOW',
  UNPAID_TIMEOUT: 'UNPAID_TIMEOUT',
  NO_RIDER_FOUND: 'NO_RIDER_FOUND',
  RECIPIENT_UNREACHABLE: 'RECIPIENT_UNREACHABLE',
  REFUSED_AT_DOOR: 'REFUSED_AT_DOOR',
  WRONG_ADDRESS: 'WRONG_ADDRESS',
  AGE_CHECK_REFUSED: 'AGE_CHECK_REFUSED',
  INCIDENT: 'INCIDENT',
} as const;

/** Failure reasons that are the customer's responsibility (§16.27 "recipient unreachable", refused at the door). */
const CUSTOMER_FAILURES: readonly string[] = [REASON.RECIPIENT_UNREACHABLE, REASON.REFUSED_AT_DOOR, REASON.WRONG_ADDRESS, REASON.AGE_CHECK_REFUSED];

export interface CancellationFees {
  preparingItemsBps: number;
  readyItemsBps: number;
  deliveryFeeBps: number;
  pickupNoShowBps: number;
  parcelArrivedFeeMinor: bigint;
  failedReturnFeeMinor: bigint;
  merchantShareBps: number;
  riderCompensationMinor: bigint;
}

export interface PolicyOrder {
  type: OrderType;
  fulfilmentMethod: 'DELIVERY' | 'PICKUP' | 'DINE_IN';
  fulfilmentStatus: FulfilmentStatus;
  riderAssigned: boolean;
  arrivedAtPickup: boolean;
  /** Captured online payment (0 when unpaid or paid in cash on site). */
  paidMinor: bigint;
  /** Item value (subtotal plus accepted item changes). */
  itemsMinor: bigint;
  /** Delivery fee with its supplements and surcharges. */
  deliveryMinor: bigint;
}

export interface PolicyRequest {
  kind: 'CANCELLED' | 'FAILED';
  actor: ActorType;
  reasonCode?: string | null;
  /** Support decides the fault (§16.2); required from support. */
  fault?: Fault | null;
  /** Support may waive the customer's fee (ignored from anyone else). */
  waiveFee?: boolean;
  /** Still within `cancellations.customerFreeWindow` after acceptance. */
  withinFreeWindow: boolean;
  /** A pickup order has waited `cancellations.pickupHoldTime` since it was ready (a no-show can be charged). */
  pickupHoldOver?: boolean;
  /** The order is in the no-rider alert, so the customer may cancel for free (§16.27). */
  noRiderAlertOpen?: boolean;
}

export type Decision =
  | { allowed: false; stage: CancellationStage; refusal: 'CANCELLATION_NOT_ALLOWED' | 'FAULT_REQUIRED' }
  | {
      allowed: true;
      stage: CancellationStage;
      fault: Fault;
      feeMinor: bigint;
      /** Fee the rules gave before it was capped at what the customer paid. */
      feeDueMinor: bigint;
      refundMinor: bigint;
      merchantCompMinor: bigint;
      riderCompMinor: bigint;
      /** Who funds the compensations when the customer did not pay for them. */
      compensationPayer: 'CUSTOMER_FEE' | 'MERCHANT' | 'PLATFORM';
      stockConsumed: boolean;
    };

export function stageOf(o: Pick<PolicyOrder, 'type' | 'fulfilmentMethod' | 'fulfilmentStatus' | 'riderAssigned' | 'arrivedAtPickup'>): CancellationStage {
  const s = o.fulfilmentStatus;
  if (s === 'CREATED') return 'NOT_PLACED';
  if (o.type === 'PARCEL') {
    if (s === 'PICKED_UP' || s === 'DELIVERED' || s === 'FAILED') return 'PARCEL_PICKED_UP';
    return o.riderAssigned && o.arrivedAtPickup ? 'PARCEL_RIDER_AT_SENDER' : 'PARCEL_BEFORE_PICKUP';
  }
  if (s === 'PLACED') return 'BEFORE_ACCEPTANCE';
  if (o.fulfilmentMethod !== 'DELIVERY') return s === 'READY_FOR_PICKUP' ? 'PICKUP_READY' : 'PREPARING';
  if (s === 'PICKED_UP' || s === 'DELIVERED' || s === 'FAILED') return 'ON_THE_WAY';
  if (s === 'READY_FOR_PICKUP' || o.riderAssigned) return 'READY';
  return 'PREPARING';
}

const pct = (amount: bigint, bps: number) => roundHalfUp(amount * BigInt(bps), BPS);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** The fee when the customer is at fault, split into its item part (shared with the merchant) and the rest. */
function customerFee(stage: CancellationStage, o: PolicyOrder, f: CancellationFees, req: PolicyRequest): { items: bigint; other: bigint } {
  if (req.kind === 'FAILED') {
    // Meals cannot come back: the whole order was brought to the door and is due (§16.27).
    // Other goods return to the merchant: the customer pays the trip and the return.
    if (o.type !== 'FOOD') return { items: 0n, other: o.deliveryMinor + f.failedReturnFeeMinor };
    const items = pct(o.itemsMinor, f.readyItemsBps);
    return { items, other: o.paidMinor > items ? o.paidMinor - items : 0n };
  }
  switch (stage) {
    case 'PREPARING':
      return { items: req.withinFreeWindow ? 0n : pct(o.itemsMinor, f.preparingItemsBps), other: 0n };
    case 'READY':
      return { items: pct(o.itemsMinor, f.readyItemsBps), other: o.riderAssigned ? pct(o.deliveryMinor, f.deliveryFeeBps) : 0n };
    case 'PICKUP_READY':
      return { items: pct(o.itemsMinor, f.pickupNoShowBps), other: 0n };
    case 'PARCEL_RIDER_AT_SENDER':
      return { items: 0n, other: f.parcelArrivedFeeMinor };
    case 'ON_THE_WAY':
      return { items: pct(o.itemsMinor, f.readyItemsBps), other: o.deliveryMinor };
    case 'PARCEL_PICKED_UP':
      return { items: 0n, other: o.deliveryMinor + f.failedReturnFeeMinor };
    default:
      return { items: 0n, other: 0n };
  }
}

function faultOf(stage: CancellationStage, o: PolicyOrder, req: PolicyRequest): Fault | 'REFUSED' | 'FAULT_REQUIRED' {
  const code = req.reasonCode ?? null;
  switch (req.actor) {
    case 'CUSTOMER':
      if (req.kind !== 'CANCELLED' || stage === 'ON_THE_WAY' || stage === 'PARCEL_PICKED_UP') return 'REFUSED';
      if (code === REASON.NO_RIDER_FOUND && req.noRiderAlertOpen) return 'PLATFORM';
      return stage === 'NOT_PLACED' || stage === 'BEFORE_ACCEPTANCE' || stage === 'PARCEL_BEFORE_PICKUP' ? 'NONE' : 'CUSTOMER';
    case 'MERCHANT':
      if (req.kind !== 'CANCELLED' || o.type === 'PARCEL' || stage === 'ON_THE_WAY') return 'REFUSED';
      // A no-show is the customer's only once the hold time is over.
      return code === REASON.PICKUP_NO_SHOW && stage === 'PICKUP_READY' && req.pickupHoldOver ? 'CUSTOMER' : 'MERCHANT';
    case 'RIDER':
      if (req.kind !== 'FAILED') return 'REFUSED';
      return code && CUSTOMER_FAILURES.includes(code) ? 'CUSTOMER' : 'NONE';
    case 'SUPPORT':
      return req.fault ?? 'FAULT_REQUIRED';
    case 'SYSTEM':
      if (code === REASON.MERCHANT_ACCEPTANCE_TIMEOUT) return 'MERCHANT';
      if (code === REASON.PICKUP_NO_SHOW && stage === 'PICKUP_READY' && req.pickupHoldOver) return 'CUSTOMER';
      if (code === REASON.NO_RIDER_FOUND) return 'PLATFORM';
      return 'NONE';
    default:
      return 'REFUSED';
  }
}

export function decide(o: PolicyOrder, f: CancellationFees, req: PolicyRequest): Decision {
  const stage = stageOf(o);
  const fault = faultOf(stage, o, req);
  if (fault === 'REFUSED') return { allowed: false, stage, refusal: 'CANCELLATION_NOT_ALLOWED' };
  if (fault === 'FAULT_REQUIRED') return { allowed: false, stage, refusal: 'FAULT_REQUIRED' };

  const waived = req.actor === 'SUPPORT' && Boolean(req.waiveFee);
  const due = fault === 'CUSTOMER' && !waived ? customerFee(stage, o, f, req) : { items: 0n, other: 0n };
  const feeDueMinor = due.items + due.other;
  const feeMinor = min(feeDueMinor, o.paidMinor);
  // The rider is compensated for a job cancelled after they were assigned, unless the rider caused it.
  const riderEligible = req.kind === 'CANCELLED' && o.riderAssigned && fault !== 'RIDER' && (stage === 'READY' || stage === 'PREPARING' || stage === 'PARCEL_RIDER_AT_SENDER');
  let merchantCompMinor = pct(due.items, f.merchantShareBps);
  const riderCompMinor = riderEligible ? f.riderCompensationMinor : 0n;
  const compensationPayer = fault === 'CUSTOMER' ? 'CUSTOMER_FEE' : fault === 'MERCHANT' ? 'MERCHANT' : 'PLATFORM';
  if (compensationPayer === 'CUSTOMER_FEE') {
    // What the customer did not pay cannot be passed on, except the rider's compensation, which the platform guarantees.
    merchantCompMinor = min(merchantCompMinor, feeMinor);
  }
  const stockConsumed = req.kind === 'CANCELLED' && fault === 'CUSTOMER' && o.type === 'FOOD' && due.items > 0n;
  return { allowed: true, stage, fault, feeMinor, feeDueMinor, refundMinor: o.paidMinor - feeMinor, merchantCompMinor, riderCompMinor, compensationPayer, stockConsumed };
}
