import type { AssignmentStatus, FulfilmentStatus, OrderMachine, PaymentStatus, PrescriptionStatus } from '../../generated/prisma/enums';

/**
 * The three independent order state machines plus the pharmacy sub-flow
 * (§5.2–§5.5), as data. This module (apps/api/src/orders/state/) is the only
 * code allowed to change these fields (§2A.3); docs/state-machines.md is
 * generated from these tables (src/orders/state/docs.ts).
 */

export type ActorType = 'CUSTOMER' | 'MERCHANT' | 'PHARMACIST' | 'RIDER' | 'SUPPORT' | 'SYSTEM';

/** Named prerequisites checked by OrderStateService (see GUARD_DOCS). */
export type Guard =
  | 'paymentOkToPlace'
  | 'merchantOrder'
  | 'parcelOrder'
  | 'pharmacyChecksPassed'
  | 'noPendingCustomerConfirmation'
  | 'deliveryOrder'
  | 'pickupOrDineIn'
  | 'pickupOrder'
  | 'assignedToActor'
  | 'handoverVerifiedOrSupport'
  | 'paymentSucceeded'
  | 'ageCheckDone'
  | 'reasonRequired'
  | 'reasonRequiredUnlessCustomer'
  | 'cancellationPolicyAllows'
  | 'cashPayment'
  | 'dispatchPrerequisites'
  | 'pendingOfferForActor'
  | 'riderHasNoActiveJob'
  | 'notPickedUp';

export interface Transition<S extends string> {
  from: readonly S[];
  to: S;
  actors: readonly ActorType[];
  guards: readonly Guard[];
  note: string;
}

export const FULFILMENT: readonly Transition<FulfilmentStatus>[] = [
  { from: ['CREATED'], to: 'PLACED', actors: ['SYSTEM'], guards: ['paymentOkToPlace'], note: 'Pay-on-site/cash allowed, or prepaid payment SUCCEEDED.' },
  { from: ['CREATED'], to: 'CANCELLED', actors: ['CUSTOMER', 'SYSTEM'], guards: [], note: 'Payment expired or abandoned; not yet placed.' },
  { from: ['PLACED'], to: 'MERCHANT_ACCEPTED', actors: ['MERCHANT'], guards: ['merchantOrder', 'pharmacyChecksPassed', 'noPendingCustomerConfirmation'], note: 'Merchant staff of that store.' },
  { from: ['PLACED'], to: 'READY_FOR_PICKUP', actors: ['SYSTEM'], guards: ['parcelOrder'], note: 'Parcels skip merchant states.' },
  { from: ['MERCHANT_ACCEPTED'], to: 'PREPARING', actors: ['MERCHANT'], guards: [], note: 'Prep time required.' },
  { from: ['PREPARING'], to: 'READY_FOR_PICKUP', actors: ['MERCHANT'], guards: [], note: '' },
  { from: ['READY_FOR_PICKUP'], to: 'PICKED_UP', actors: ['RIDER'], guards: ['deliveryOrder', 'assignedToActor'], note: 'Assignment ASSIGNED to this rider.' },
  { from: ['PICKED_UP'], to: 'DELIVERED', actors: ['RIDER', 'SUPPORT'], guards: ['assignedToActor', 'handoverVerifiedOrSupport', 'paymentSucceeded', 'ageCheckDone'], note: 'Delivery code (§10.3) or support override with reason; payment SUCCEEDED.' },
  { from: ['READY_FOR_PICKUP'], to: 'COLLECTED', actors: ['MERCHANT'], guards: ['pickupOrDineIn', 'handoverVerifiedOrSupport', 'paymentSucceeded', 'ageCheckDone'], note: 'Pickup code / dine-in check-in; cash collection recorded.' },
  { from: ['READY_FOR_PICKUP'], to: 'CANCELLED', actors: ['SYSTEM', 'MERCHANT'], guards: ['pickupOrder', 'reasonRequired', 'cancellationPolicyAllows'], note: 'Pickup no-show after the hold time (§16.24).' },
  { from: ['PICKED_UP'], to: 'FAILED', actors: ['RIDER', 'SUPPORT'], guards: ['assignedToActor', 'reasonRequired', 'cancellationPolicyAllows'], note: 'Unreachable, refused, wrong address, age check refused; settled by the cancellation policy (§16.26, §16.27).' },
  {
    from: ['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'],
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'MERCHANT', 'SUPPORT', 'SYSTEM'],
    guards: ['reasonRequiredUnlessCustomer', 'notPickedUp', 'cancellationPolicyAllows'],
    note: 'Per stage and actor (§16.26): fee, refund, compensations and stock. Merchant and support give a reason; support also decides the fault.',
  },
  { from: ['PICKED_UP'], to: 'CANCELLED', actors: ['SUPPORT'], guards: ['reasonRequired', 'cancellationPolicyAllows'], note: 'Support only, with the refund decision (fault); the goods come back (§16.26).' },
];

export const PAYMENT: readonly Transition<PaymentStatus>[] = [
  { from: ['UNPAID'], to: 'PENDING', actors: ['SYSTEM'], guards: [], note: 'Attempt initiated.' },
  { from: ['PENDING'], to: 'SUCCEEDED', actors: ['SYSTEM'], guards: [], note: 'Verified with the provider (§7.3).' },
  { from: ['PENDING'], to: 'FAILED', actors: ['SYSTEM'], guards: [], note: '' },
  { from: ['PENDING'], to: 'EXPIRED', actors: ['SYSTEM'], guards: [], note: '' },
  { from: ['FAILED', 'EXPIRED'], to: 'PENDING', actors: ['SYSTEM'], guards: [], note: 'New attempt, new idempotency key.' },
  { from: ['UNPAID'], to: 'SUCCEEDED', actors: ['MERCHANT', 'RIDER', 'SYSTEM'], guards: ['cashPayment'], note: 'Cash collection confirmed (pay on site, or cash on delivery if re-enabled).' },
  { from: ['SUCCEEDED', 'PARTIALLY_REFUNDED'], to: 'REFUND_PENDING', actors: ['SYSTEM', 'SUPPORT'], guards: [], note: 'Refund flow (§7.5).' },
  { from: ['REFUND_PENDING'], to: 'PARTIALLY_REFUNDED', actors: ['SYSTEM'], guards: [], note: '' },
  { from: ['REFUND_PENDING'], to: 'REFUNDED', actors: ['SYSTEM'], guards: [], note: '' },
];

export const ASSIGNMENT: readonly Transition<AssignmentStatus>[] = [
  { from: ['UNASSIGNED'], to: 'OFFERED', actors: ['SYSTEM', 'SUPPORT'], guards: ['deliveryOrder', 'dispatchPrerequisites'], note: 'Dispatcher/system. PICKUP orders never enter dispatch.' },
  { from: ['OFFERED'], to: 'ASSIGNED', actors: ['RIDER'], guards: ['dispatchPrerequisites', 'pendingOfferForActor', 'riderHasNoActiveJob'], note: 'Rider accepts their offer; atomic (row lock + assignment version).' },
  { from: ['OFFERED'], to: 'EXPIRED', actors: ['SYSTEM', 'RIDER'], guards: ['pendingOfferForActor'], note: 'Timeout or reject.' },
  { from: ['EXPIRED', 'RELEASED'], to: 'OFFERED', actors: ['SYSTEM', 'SUPPORT'], guards: ['dispatchPrerequisites'], note: 'Next rider / larger radius.' },
  { from: ['EXPIRED', 'RELEASED'], to: 'UNASSIGNED', actors: ['SYSTEM', 'SUPPORT'], guards: [], note: 'Manual queue.' },
  { from: ['ASSIGNED'], to: 'RELEASED', actors: ['RIDER', 'SUPPORT', 'SYSTEM'], guards: ['assignedToActor', 'notPickedUp', 'reasonRequiredUnlessCustomer'], note: 'Rider drops before pickup; admin reassigns with reason.' },
];

export const PRESCRIPTION: readonly Transition<PrescriptionStatus>[] = [
  { from: ['PENDING'], to: 'APPROVED', actors: ['PHARMACIST'], guards: [], note: 'Pharmacist role only.' },
  { from: ['PENDING'], to: 'REJECTED', actors: ['PHARMACIST'], guards: ['reasonRequired'], note: 'Pharmacist role only.' },
];

export const MACHINE_TABLES: Record<OrderMachine, readonly Transition<string>[]> = {
  FULFILMENT,
  PAYMENT,
  ASSIGNMENT,
  PRESCRIPTION,
};

export const MACHINE_FIELD = {
  FULFILMENT: 'fulfilmentStatus',
  PAYMENT: 'paymentStatus',
  ASSIGNMENT: 'assignmentStatus',
  PRESCRIPTION: 'prescriptionStatus',
} as const satisfies Record<OrderMachine, string>;

export const TERMINAL_FULFILMENT: readonly FulfilmentStatus[] = ['DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED'];

/** Finds the transition rows that allow from → to (several rows may share a target). */
export function findTransitions(machine: OrderMachine, from: string, to: string): Transition<string>[] {
  return MACHINE_TABLES[machine].filter((t) => t.to === to && t.from.includes(from));
}

export const GUARD_DOCS: Record<Guard, string> = {
  paymentOkToPlace: 'Pay on site (PICKUP/DINE_IN cash), cash delivery while cashOnDelivery is on, or payment SUCCEEDED.',
  merchantOrder: 'FOOD, GROCERY, SHOP or PHARMACY.',
  parcelOrder: 'PARCEL only.',
  pharmacyChecksPassed: 'Pharmacy: prescription APPROVED (if required) and availability confirmed (§5.5).',
  noPendingCustomerConfirmation: 'No ChangeRequest waiting for the customer (§16.15).',
  deliveryOrder: 'fulfilmentMethod DELIVERY.',
  pickupOrDineIn: 'fulfilmentMethod PICKUP or DINE_IN.',
  pickupOrder: 'fulfilmentMethod PICKUP.',
  assignedToActor: 'A rider acts only on an order assigned to them (support and system are not limited).',
  handoverVerifiedOrSupport: 'Delivery/pickup code verified (§10.3), or support override with a reason.',
  paymentSucceeded: 'Payment SUCCEEDED (prepaid, at the door, or cash collected).',
  ageCheckDone: 'Age-restricted items: ID checked at handover (§16.48).',
  reasonRequired: 'A reason is required.',
  reasonRequiredUnlessCustomer: 'A reason is required, except from the customer.',
  cancellationPolicyAllows: 'The cancellation policy allows this actor at this stage (§16.26); support gives the fault.',
  cashPayment: 'Payment method is CASH.',
  dispatchPrerequisites: 'Fulfilment ≥ PLACED and not finished, payment OK (cash or SUCCEEDED), pharmacy checks passed, no pending customer confirmation (§5.4).',
  pendingOfferForActor: 'A rider needs their own pending, unexpired offer made for the current assignment version (§9); system is not limited.',
  riderHasNoActiveJob: 'Pilot rule: one active delivery per rider (§9).',
  notPickedUp: 'Not yet PICKED_UP.',
};
