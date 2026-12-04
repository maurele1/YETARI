# Yetari spec — Country configuration, order model and state machines, idempotency

## 3. Country configuration
Every country is a configuration record (seeded from `packages/config/countries/<iso>.ts`, stored in DB, editable only by platform admins):
- ISO code; currency code + minor-unit precision; supported languages + default language (each language enabled only when complete, §12.8; available: fr, en; prepared: pt, es)
- International calling code + phone validation rules
- Time zone
- Enabled payment providers + their capabilities (§7.6)
- Cities → zones (polygons) → pricing rules → operating hours
- Taxes and tax registration (§16.1)
- Feature flags (e.g. `parcels`, `pharmacy`, `whatsappOrdering`, `cashOnDelivery` (**OFF by default**, §7.9), `payAtDoorOnline`, and the §18 growth features: `sellerCod`, `diasporaOrdering`, `scheduledOrders`, `groupOrders`, `corporateAccounts`, `errands`, `gasDelivery`, `voiceNotes`, `referrals`, `subscriptions`, `promotions`, `riderInstantPayout`, `riderIncentives`, `riderSafety`, `landmarkNotes`, `batching`, `aiSupport`, `aiInsights`, `personalisation`, `aiAssistant`, `discover`, `habitReminders`, `sponsoredPlacements` (+ per-capability switches, §18.10.1), `lowDataWeb`, `ussd`, `aureliusPayWallet`). Services & Réservations flags: `hotels`, `healthAppointments`, `technicians` (+ one per technician category), `partnerSubscriptionFees` (OFF), `customerBookingFees` (OFF). Payment flags: `payByRelative` (+ per channel and invoice type), one per payment method. Core flags: `scheduling`, `selfPickup`, `dineIn`, `linkedRides`, `returnRideSuggestion`, `multiMerchantOrders` (off). Ride flags: `rides`, `rideMoto`, `rideTricycle`, `rideCarEco`, `rideCarComfort`, `rideCarXl`, `priceOffers`, `womenDriverPreference`, `scheduledRides`. All §17 and §18 flags default **off**.
- `enabled` flag (only enabled countries accept orders)

**Cameroon (CM), the only enabled country:**
- Currency **XAF**, 0 decimal places
- Languages: `fr` (default), `en`
- Calling code **+237**, national numbers 9 digits
- Time zone **Africa/Douala**
- Payment methods: CASH, MTN_MOMO, ORANGE_MONEY; then CARD (Visa/Mastercard), BANK_TRANSFER and international partners when a provider supports them (§16.17)

Relations: `Country 1—n City 1—n Zone`. Merchants, addresses and orders resolve to a zone. Financial records always store `countryCode` and `currency`.

## 5. Order model and state machines
An order has three **independent** state machines plus type-specific sub-statuses. Transition rules live in one backend module (`apps/api/src/orders/state/`) and are the only code allowed to change these fields.

### 5.1 Order types
- FOOD, GROCERY, SHOP (any boutique/retail store): require merchant acceptance and preparation.
- PHARMACY: merchant flow + prescription and availability checks (§5.5).
- PARCEL: no merchant states; requires pickup contact, recipient name + phone, size, payer.

### 5.2 A. Fulfilment status
`CREATED, PLACED, MERCHANT_ACCEPTED, PREPARING, READY_FOR_PICKUP, PICKED_UP, DELIVERED, COLLECTED, CANCELLED, FAILED`

Every order has a `fulfilmentMethod`: DELIVERY, PICKUP (§16.24) or DINE_IN (§16.37), and an optional `scheduledFor` time. DINE_IN orders also have a separate **reservation status** (§16.37).

| From → To | Actor | Prerequisites | Notes / failure handling |
|---|---|---|---|
| CREATED → PLACED | system | Pay-on-site (pickup/dine-in/hotel/clinic), eligible cash rides, or **pay-at-door online** for eligible customers (§7.9): zone + quote valid. **Prepaid** online: payment **SUCCEEDED** (verified). | If payment FAILED/EXPIRED → stays CREATED, customer may retry; auto-cancel after configurable timeout. |
| CREATED → CANCELLED | customer, system | Not yet placed | Payment expired/abandoned. |
| PLACED → MERCHANT_ACCEPTED | merchant staff of that store | FOOD/GROCERY/SHOP/PHARMACY. Pharmacy: §5.5 checks passed. | Merchant acceptance timeout → support alert, then auto-cancel. |
| PLACED → READY_FOR_PICKUP | system | PARCEL only | Parcels skip merchant states. |
| MERCHANT_ACCEPTED → PREPARING | merchant staff | — | Prep time required. |
| PREPARING → READY_FOR_PICKUP | merchant staff | — | |
| READY_FOR_PICKUP → PICKED_UP | assigned rider | Assignment = ASSIGNED to this rider | Parcel: optional sender confirmation. |
| PICKED_UP → DELIVERED | assigned rider | Valid delivery code (§10.3), or support override with reason. Payment SUCCEEDED (prepaid or pay-at-door online); cash collection recorded only if cash on delivery is re-enabled. | |
| READY_FOR_PICKUP → COLLECTED | merchant staff | PICKUP only: valid customer **pickup code** (§10.3 rules). Cash: collection recorded. | No rider assignment for self-pickup. |
| READY_FOR_PICKUP → COLLECTED (dine-in) | merchant staff | DINE_IN: customer checked in with the **check-in code** and the meal served. | No rider assignment for dine-in. |
| READY_FOR_PICKUP → CANCELLED (no-show) | system, merchant | PICKUP: customer did not come within the hold time | No-show rules §16.24. |
| PICKED_UP → FAILED | rider, support | Reason required (unreachable, refused, wrong address) | Triggers return/restock and refund/reconciliation as applicable. |
| PLACED/ACCEPTED/PREPARING/READY → CANCELLED | customer (only before MERCHANT_ACCEPTED), merchant (reject with reason), support (with reason) | Not PICKED_UP | Paid orders → refund flow (§7.5). Assignment released. |

### 5.3 B. Payment status (per order, derived from payment attempts)
`UNPAID, PENDING, SUCCEEDED, FAILED, EXPIRED, REFUND_PENDING, PARTIALLY_REFUNDED, REFUNDED`

- UNPAID → PENDING (attempt initiated) → SUCCEEDED | FAILED | EXPIRED
- FAILED/EXPIRED → PENDING (new attempt, new idempotency key)
- SUCCEEDED → REFUND_PENDING → PARTIALLY_REFUNDED | REFUNDED
- **Never** SUCCEEDED → FAILED/EXPIRED. An older failure never overwrites a verified success.
- Pay-on-site / eligible cash ride orders: UNPAID until the merchant/partner or driver confirms collection, then SUCCEEDED (provider CASH). **Pay-at-door online** orders: UNPAID until the mobile-money payment at the door SUCCEEDS; handover is blocked before that.
- **Prepaid** mobile-money/card orders cannot leave CREATED until SUCCEEDED (pay-at-door online is the only exception, for eligible customers, §7.9).

### 5.4 C. Assignment status
`UNASSIGNED, OFFERED, ASSIGNED, EXPIRED, RELEASED`

- UNASSIGNED → OFFERED (dispatcher/system) → ASSIGNED (rider accepts, atomic, §9) | EXPIRED (timeout/reject)
- EXPIRED → OFFERED (next rider / larger radius) or UNASSIGNED (manual queue)
- ASSIGNED → RELEASED (rider drops before pickup, admin reassign with reason) → OFFERED/UNASSIGNED
- PICKUP orders never enter dispatch (assignment stays UNASSIGNED).
- Dispatch may start while the order is PREPARING. Prerequisites to offer: fulfilment ≥ PLACED, payment OK (cash or SUCCEEDED), pharmacy checks passed, no pending customer confirmation.

### 5.5 Pharmacy sub-flow
- `prescriptionStatus`: NOT_REQUIRED | PENDING | APPROVED | REJECTED (pharmacist role only).
- `availabilityConfirmed`: boolean, set by pharmacy.
- Any price or product change creates a `ChangeRequest` (the same mechanism used by all merchant types, §16.15) the **customer must confirm**; until confirmed, the order cannot be accepted or dispatched. Mobile-money price increases require an additional payment attempt; decreases create a partial refund.
- Dispatch is blocked until prescription APPROVED (if required) and availability confirmed.

### 5.6 Audit log
Every transition in any state machine writes an `OrderEvent`: `eventId, orderId, machine (FULFILMENT|PAYMENT|ASSIGNMENT|PRESCRIPTION), actorType, actorId, fromState, toState, timestamp (UTC), reason`. Append-only.

## 6. Idempotency
- Required `Idempotency-Key` header on: order creation, payment initiation, refunds, payouts, cash remittance recording.
- Keys are stored with the request hash and response; same key + same payload → same response; same key + different payload → 409.
- Mobile clients generate the key once per user intent and reuse it on network retries.
