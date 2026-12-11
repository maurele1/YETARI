# Order state machines

<!-- Generated from apps/api/src/orders/state/transitions.ts by `pnpm --filter @yetari/api docs:states`. Do not edit by hand. -->

Fulfilment, payment, assignment and the pharmacy prescription check are **independent** state machines on one order (§2A.3, §5). Only `OrderStateService` (`apps/api/src/orders/state/`) changes them. Every change:

- locks the order row (`SELECT … FOR UPDATE`) and, when the caller sends one, checks the order `version` (stale screens get `VERSION_CONFLICT`, §12.4);
- checks that the transition exists (`TRANSITION_NOT_ALLOWED`), that the actor may make it (`ACTOR_NOT_ALLOWED`) and every prerequisite (`TRANSITION_PREREQUISITE` with the guard name);
- bumps the version and appends an `OrderEvent` (machine, from, to, actor type and id, reason) in the same transaction. `OrderEvent` is append-only (database trigger).

## Cascades

- Payment `SUCCEEDED` while fulfilment is `CREATED` → fulfilment `PLACED`; for parcels, then `READY_FOR_PICKUP` (parcels skip merchant states).
- Cash orders (pickup or dine-in paid on site) are `PLACED` when created (reason `PAY_ON_SITE`).
- Fulfilment `CANCELLED` → payment `REFUND_PENDING` if it had succeeded; assignment `RELEASED` (if assigned) or `EXPIRED` (if offered).
- Cancellation with reason `MERCHANT_ACCEPTANCE_TIMEOUT` counts a missed order for the store; after `orders.missedOrdersAutoPause` in a row the store is paused automatically (audited). An accepted order resets the count.

## Fulfilment (§5.2)

```mermaid
stateDiagram-v2
  CREATED --> PLACED
  CREATED --> CANCELLED
  PLACED --> MERCHANT_ACCEPTED
  PLACED --> READY_FOR_PICKUP
  MERCHANT_ACCEPTED --> PREPARING
  PREPARING --> READY_FOR_PICKUP
  READY_FOR_PICKUP --> PICKED_UP
  PICKED_UP --> DELIVERED
  READY_FOR_PICKUP --> COLLECTED
  READY_FOR_PICKUP --> CANCELLED
  PICKED_UP --> FAILED
  PLACED --> CANCELLED
  MERCHANT_ACCEPTED --> CANCELLED
  PREPARING --> CANCELLED
  PICKED_UP --> CANCELLED
```

| From | To | Who | Prerequisites | Notes |
| --- | --- | --- | --- | --- |
| CREATED | PLACED | SYSTEM | `paymentOkToPlace` | Pay-on-site/cash allowed, or prepaid payment SUCCEEDED. |
| CREATED | CANCELLED | CUSTOMER, SYSTEM | — | Payment expired or abandoned; not yet placed. |
| PLACED | MERCHANT_ACCEPTED | MERCHANT | `merchantOrder`, `pharmacyChecksPassed`, `noPendingCustomerConfirmation` | Merchant staff of that store. |
| PLACED | READY_FOR_PICKUP | SYSTEM | `parcelOrder` | Parcels skip merchant states. |
| MERCHANT_ACCEPTED | PREPARING | MERCHANT | — | Prep time required. |
| PREPARING | READY_FOR_PICKUP | MERCHANT | — | — |
| READY_FOR_PICKUP | PICKED_UP | RIDER | `deliveryOrder`, `assignedToActor` | Assignment ASSIGNED to this rider. |
| PICKED_UP | DELIVERED | RIDER, SUPPORT | `assignedToActor`, `handoverVerifiedOrSupport`, `paymentSucceeded`, `ageCheckDone` | Delivery code (§10.3) or support override with reason; payment SUCCEEDED. |
| READY_FOR_PICKUP | COLLECTED | MERCHANT | `pickupOrDineIn`, `handoverVerifiedOrSupport`, `paymentSucceeded`, `ageCheckDone` | Pickup code / dine-in check-in; cash collection recorded. |
| READY_FOR_PICKUP | CANCELLED | SYSTEM, MERCHANT | `pickupOrder`, `reasonRequired`, `cancellationPolicyAllows` | Pickup no-show after the hold time (§16.24). |
| PICKED_UP | FAILED | RIDER, SUPPORT | `assignedToActor`, `reasonRequired`, `cancellationPolicyAllows` | Unreachable, refused, wrong address, age check refused; settled by the cancellation policy (§16.26, §16.27). |
| PLACED, MERCHANT_ACCEPTED, PREPARING, READY_FOR_PICKUP | CANCELLED | CUSTOMER, MERCHANT, SUPPORT, SYSTEM | `reasonRequiredUnlessCustomer`, `notPickedUp`, `cancellationPolicyAllows` | Per stage and actor (§16.26): fee, refund, compensations and stock. Merchant and support give a reason; support also decides the fault. |
| PICKED_UP | CANCELLED | SUPPORT | `reasonRequired`, `cancellationPolicyAllows` | Support only, with the refund decision (fault); the goods come back (§16.26). |

## Payment (§5.3, §7)

```mermaid
stateDiagram-v2
  UNPAID --> PENDING
  PENDING --> SUCCEEDED
  PENDING --> FAILED
  PENDING --> EXPIRED
  FAILED --> PENDING
  EXPIRED --> PENDING
  UNPAID --> SUCCEEDED
  SUCCEEDED --> REFUND_PENDING
  PARTIALLY_REFUNDED --> REFUND_PENDING
  REFUND_PENDING --> PARTIALLY_REFUNDED
  REFUND_PENDING --> REFUNDED
```

| From | To | Who | Prerequisites | Notes |
| --- | --- | --- | --- | --- |
| UNPAID | PENDING | SYSTEM | — | Attempt initiated. |
| PENDING | SUCCEEDED | SYSTEM | — | Verified with the provider (§7.3). |
| PENDING | FAILED | SYSTEM | — | — |
| PENDING | EXPIRED | SYSTEM | — | — |
| FAILED, EXPIRED | PENDING | SYSTEM | — | New attempt, new idempotency key. |
| UNPAID | SUCCEEDED | MERCHANT, RIDER, SYSTEM | `cashPayment` | Cash collection confirmed (pay on site, or cash on delivery if re-enabled). |
| SUCCEEDED, PARTIALLY_REFUNDED | REFUND_PENDING | SYSTEM, SUPPORT | — | Refund flow (§7.5). |
| REFUND_PENDING | PARTIALLY_REFUNDED | SYSTEM | — | — |
| REFUND_PENDING | REFUNDED | SYSTEM | — | — |

## Assignment (§5.4, §9)

```mermaid
stateDiagram-v2
  UNASSIGNED --> OFFERED
  OFFERED --> ASSIGNED
  OFFERED --> EXPIRED
  EXPIRED --> OFFERED
  RELEASED --> OFFERED
  EXPIRED --> UNASSIGNED
  RELEASED --> UNASSIGNED
  ASSIGNED --> RELEASED
```

| From | To | Who | Prerequisites | Notes |
| --- | --- | --- | --- | --- |
| UNASSIGNED | OFFERED | SYSTEM, SUPPORT | `deliveryOrder`, `dispatchPrerequisites` | Dispatcher/system. PICKUP orders never enter dispatch. |
| OFFERED | ASSIGNED | RIDER | `dispatchPrerequisites`, `pendingOfferForActor`, `riderHasNoActiveJob` | Rider accepts their offer; atomic (row lock + assignment version). |
| OFFERED | EXPIRED | SYSTEM, RIDER | `pendingOfferForActor` | Timeout or reject. |
| EXPIRED, RELEASED | OFFERED | SYSTEM, SUPPORT | `dispatchPrerequisites` | Next rider / larger radius. |
| EXPIRED, RELEASED | UNASSIGNED | SYSTEM, SUPPORT | — | Manual queue. |
| ASSIGNED | RELEASED | RIDER, SUPPORT, SYSTEM | `assignedToActor`, `notPickedUp`, `reasonRequiredUnlessCustomer` | Rider drops before pickup; admin reassigns with reason. |

## Prescription (pharmacy sub-flow, §5.5)

```mermaid
stateDiagram-v2
  PENDING --> APPROVED
  PENDING --> REJECTED
```

| From | To | Who | Prerequisites | Notes |
| --- | --- | --- | --- | --- |
| PENDING | APPROVED | PHARMACIST | — | Pharmacist role only. |
| PENDING | REJECTED | PHARMACIST | `reasonRequired` | Pharmacist role only. |

## Prerequisites

| Name | Meaning |
| --- | --- |
| `paymentOkToPlace` | Pay on site (PICKUP/DINE_IN cash), cash delivery while cashOnDelivery is on, or payment SUCCEEDED. |
| `merchantOrder` | FOOD, GROCERY, SHOP or PHARMACY. |
| `parcelOrder` | PARCEL only. |
| `pharmacyChecksPassed` | Pharmacy: prescription APPROVED (if required) and availability confirmed (§5.5). |
| `noPendingCustomerConfirmation` | No ChangeRequest waiting for the customer (§16.15). |
| `deliveryOrder` | fulfilmentMethod DELIVERY. |
| `pickupOrDineIn` | fulfilmentMethod PICKUP or DINE_IN. |
| `pickupOrder` | fulfilmentMethod PICKUP. |
| `assignedToActor` | A rider acts only on an order assigned to them (support and system are not limited). |
| `handoverVerifiedOrSupport` | Delivery/pickup code verified (§10.3), or support override with a reason. |
| `paymentSucceeded` | Payment SUCCEEDED (prepaid, at the door, or cash collected). |
| `ageCheckDone` | Age-restricted items: ID checked at handover (§16.48). |
| `reasonRequired` | A reason is required. |
| `reasonRequiredUnlessCustomer` | A reason is required, except from the customer. |
| `cancellationPolicyAllows` | The cancellation policy allows this actor at this stage (§16.26); support gives the fault. |
| `cashPayment` | Payment method is CASH. |
| `dispatchPrerequisites` | Fulfilment ≥ PLACED and not finished, payment OK (cash or SUCCEEDED), pharmacy checks passed, no pending customer confirmation (§5.4). |
| `pendingOfferForActor` | A rider needs their own pending, unexpired offer made for the current assignment version (§9); system is not limited. |
| `riderHasNoActiveJob` | Pilot rule: one active delivery per rider (§9). |
| `notPickedUp` | Not yet PICKED_UP. |
