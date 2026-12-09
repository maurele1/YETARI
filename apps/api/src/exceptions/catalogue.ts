import type { IssueOwner } from '../generated/prisma/enums';

/**
 * The exception catalogue (§16.27): for each exception, who owns it, the
 * timer (a Rules center key), the automatic first action, the message the
 * customer gets and the escalation. `handledBy` says where the automatic path
 * lives; entries that depend on a later step say which one.
 */
export interface ExceptionDefinition {
  kind: string;
  owner: IssueOwner;
  /** Rules center duration that sets the timer; null = acts at once / no timer. */
  timerRule: string | null;
  /** Owner after the timer runs out or on escalation. */
  escalatesTo: IssueOwner | null;
  /** Customer message (i18n keys `issue.<kind>.title/body`) when the customer should hear about it. */
  tellsCustomer: boolean;
  /** Automatic handling, in this release. */
  automatic: 'YES' | 'EXISTING_FLOW' | 'LATER';
  /** Build plan step that completes it, when automatic is LATER. */
  laterStep?: string;
}

export const EXCEPTIONS: readonly ExceptionDefinition[] = [
  { kind: 'MERCHANT_REJECTED', owner: 'OPS', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'YES' },
  { kind: 'MERCHANT_NO_RESPONSE', owner: 'MERCHANT', timerRule: 'exceptions.merchantReminderAfter', escalatesTo: 'OPS', tellsCustomer: false, automatic: 'YES' },
  { kind: 'MERCHANT_RELIABILITY', owner: 'OPS', timerRule: null, escalatesTo: null, tellsCustomer: false, automatic: 'YES' },
  { kind: 'NO_RIDER_FOUND', owner: 'OPS', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'YES' },
  { kind: 'WRONG_ADDRESS', owner: 'CUSTOMER', timerRule: 'exceptions.addressFixTime', escalatesTo: 'OPS', tellsCustomer: true, automatic: 'YES' },
  { kind: 'RECIPIENT_UNREACHABLE', owner: 'RIDER', timerRule: 'exceptions.recipientWaitTime', escalatesTo: 'OPS', tellsCustomer: true, automatic: 'YES' },
  { kind: 'HANDOVER_CODE_LOCKED', owner: 'SUPPORT', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'YES' },
  { kind: 'ITEM_OUT_OF_STOCK', owner: 'CUSTOMER', timerRule: 'orders.missingItemResponseTimeout', escalatesTo: null, tellsCustomer: true, automatic: 'EXISTING_FLOW' },
  { kind: 'STORE_PROBLEM', owner: 'OPS', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'YES' },
  { kind: 'RIDER_INCIDENT', owner: 'OPS', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'YES' },
  { kind: 'PARTNER_OFFLINE', owner: 'OPS', timerRule: 'exceptions.partnerOfflineAfter', escalatesTo: null, tellsCustomer: false, automatic: 'YES' },
  { kind: 'PICKUP_NOT_COLLECTED', owner: 'CUSTOMER', timerRule: 'cancellations.pickupHoldTime', escalatesTo: null, tellsCustomer: true, automatic: 'YES' },
  { kind: 'RETURN_TO_MERCHANT', owner: 'RIDER', timerRule: 'exceptions.returnToMerchantTime', escalatesTo: 'OPS', tellsCustomer: false, automatic: 'YES' },
  { kind: 'REFUND_FAILED', owner: 'FINANCE', timerRule: null, escalatesTo: null, tellsCustomer: false, automatic: 'YES' },
  { kind: 'STUCK_ORDER', owner: 'OPS', timerRule: 'exceptions.stuckOrderAfter', escalatesTo: null, tellsCustomer: false, automatic: 'YES' },
  { kind: 'DAMAGED_OR_WRONG_GOODS', owner: 'SUPPORT', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'LATER', laterStep: '1.10 cases' },
  { kind: 'MISSING_AFTER_DELIVERY', owner: 'SUPPORT', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'LATER', laterStep: '1.10 cases' },
  { kind: 'NOT_DELIVERED_DISPUTE', owner: 'SUPPORT', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'LATER', laterStep: '1.10 cases, partner flags' },
  { kind: 'PAYMENT_REVERSED', owner: 'FINANCE', timerRule: null, escalatesTo: null, tellsCustomer: false, automatic: 'LATER', laterStep: '2.x payments' },
  { kind: 'SHOP_RETURN', owner: 'SUPPORT', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'LATER', laterStep: 'returns (§16.15)' },
  { kind: 'LOST_ITEM_RIDE', owner: 'SUPPORT', timerRule: null, escalatesTo: null, tellsCustomer: true, automatic: 'LATER', laterStep: 'rides (§17.9)' },
];

const byKind = new Map(EXCEPTIONS.map((e) => [e.kind, e]));
export function exceptionDef(kind: string): ExceptionDefinition {
  const d = byKind.get(kind);
  if (!d) throw new Error(`Unknown exception kind ${kind}`);
  return d;
}

/** What a rider can report from the job screen. */
export const RIDER_REPORTS = ['RECIPIENT_UNREACHABLE', 'WRONG_ADDRESS', 'RIDER_INCIDENT'] as const;
export type RiderReport = (typeof RIDER_REPORTS)[number];
