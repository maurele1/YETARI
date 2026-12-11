import { z } from 'zod';
import { FAULTS, Id, Money } from './schemas';

/**
 * Contracts for cancellations, refunds and exceptions (step 1.7b, §16.26,
 * §16.27, §7.5): the fee preview, the customer's choice when no rider is
 * found, rider reports, the exceptions queue and an order's money trail.
 */

const reason = z.string().trim().min(3).max(500);
const STAGES = ['NOT_PLACED', 'BEFORE_ACCEPTANCE', 'PREPARING', 'READY', 'ON_THE_WAY', 'PICKUP_READY', 'PARCEL_BEFORE_PICKUP', 'PARCEL_RIDER_AT_SENDER', 'PARCEL_PICKED_UP'] as const;
const OWNERS = ['CUSTOMER', 'MERCHANT', 'RIDER', 'OPS', 'SUPPORT', 'FINANCE'] as const;
const ISSUE_STATUSES = ['OPEN', 'ESCALATED', 'RESOLVED'] as const;

/** What cancelling now would cost the customer (§16.26, §16.31: shown before they confirm). */
export const CancellationPreview = z
  .object({
    allowed: z.boolean(),
    /** Why not, when not allowed (e.g. CANCEL_TOO_LATE once the rider left). */
    refusal: z.string().nullable(),
    stage: z.enum(STAGES),
    paid: Money,
    fee: Money,
    refund: Money,
    fault: z.enum(FAULTS).nullable(),
  })
  .meta({ id: 'CancellationPreview' });

/** A settled cancellation or failure, as the customer and staff see it. */
export const CancellationDto = z
  .object({
    kind: z.enum(['CANCELLED', 'FAILED']),
    stage: z.enum(STAGES),
    actorType: z.string(),
    reasonCode: z.string().nullable(),
    fault: z.enum(FAULTS),
    paid: Money,
    fee: Money,
    refund: Money,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Cancellation' });

export const NoRiderChoiceInput = z.object({ choice: z.enum(['WAIT', 'CANCEL']) }).meta({ id: 'NoRiderChoiceInput' });

/** The issue the customer should know about on the tracking screen (i18n `issue.<kind>.title/body`). */
export const CustomerIssue = z.object({ kind: z.string(), since: z.iso.datetime(), data: z.record(z.string(), z.unknown()).nullable() }).meta({ id: 'CustomerIssue' });

export const RiderIssueInput = z
  .object({ kind: z.enum(['RECIPIENT_UNREACHABLE', 'WRONG_ADDRESS', 'RIDER_INCIDENT']), note: z.string().trim().max(500).nullable().optional() })
  .meta({ id: 'RiderIssueInput' });

export const IssueDto = z
  .object({
    id: Id,
    orderId: Id,
    orderNumber: z.string(),
    orderStatus: z.string(),
    kind: z.string(),
    status: z.enum(ISSUE_STATUSES),
    owner: z.enum(OWNERS),
    dueAt: z.iso.datetime().nullable(),
    step: z.number().int(),
    note: z.string().nullable(),
    data: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.iso.datetime(),
    escalatedAt: z.iso.datetime().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    resolution: z.string().nullable(),
  })
  .meta({ id: 'Issue' });
export const IssueQuery = z.object({ city: Id, status: z.enum(['open', 'all']).default('open') });
export const ResolveIssueInput = z.object({ resolution: reason }).meta({ id: 'ResolveIssueInput' });
export const ReissueCodeInput = z.object({ reason }).meta({ id: 'ReissueCodeInput' });

export const ExceptionDefinitionDto = z
  .object({
    kind: z.string(),
    owner: z.enum(OWNERS),
    timerRule: z.string().nullable(),
    escalatesTo: z.enum(OWNERS).nullable(),
    tellsCustomer: z.boolean(),
    automatic: z.enum(['YES', 'EXISTING_FLOW', 'LATER']),
    laterStep: z.string().nullable(),
  })
  .meta({ id: 'ExceptionDefinition' });

export const RefundDto = z
  .object({
    id: Id,
    amount: Money,
    status: z.enum(['REQUESTED', 'APPROVED', 'SUBMITTED', 'SUCCEEDED', 'FAILED']),
    reason: z.string(),
    approvedByPolicy: z.boolean(),
    providerReference: z.string().nullable(),
    failureReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Refund' });

export const JournalDto = z
  .object({
    id: Id,
    purpose: z.string(),
    sourceEventId: z.string(),
    createdAt: z.iso.datetime(),
    entries: z.array(z.object({ account: z.string(), amount: Money })),
  })
  .meta({ id: 'Journal' });

/** An order's money trail for finance and support (§8.1, §7.5). */
export const OrderMoney = z
  .object({ cancellation: CancellationDto.nullable(), refunds: z.array(RefundDto), journals: z.array(JournalDto) })
  .meta({ id: 'OrderMoney' });

export const DevRefundResultInput = z
  .object({ succeeded: z.boolean(), providerReference: z.string().trim().min(1).max(120).optional(), failureReason: z.string().trim().min(1).max(300).optional() })
  .meta({ id: 'DevRefundResultInput' });
