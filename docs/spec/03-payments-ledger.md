# Yetari spec — Payments, Aurelius Pay, payment-method changes, cash policy, ledger and payouts

## 7. Payments
### 7.1 Provider interface
`PaymentProvider`: `capabilities`, `initiateCollection`, `getTransaction` (authoritative status query), `verifyCallback`, `refund?`, `payout?`. Implementations: `CashProvider`, one aggregator (Campay, Notch Pay or CinetPay — founder chooses), and later **Aurelius Pay** through the same interface. Fee savings from Aurelius Pay are to be measured after funding, processing and settlement costs are known — not assumed.

### 7.2 Data model
- `PaymentAttempt`: unique `(provider, providerRef)` and unique `idempotencyKey`; fields: orderId, amountMinor, currency, merchantAccountId, internalRef, status, timestamps.
- `WebhookEvent`: unique `(provider, providerEventId)`; raw payload, signature result, processing status.
- **Fallback event identity** when a provider sends no event ID: `sha256(provider | providerRef | reportedStatus | providerTimestamp)` — documented per provider adapter.

### 7.3 Callback processing (queued, transactional)
1. Verify callback with the provider's documented mechanism (signature/secret). Reject unverifiable.
2. Store `WebhookEvent` (dedupe by identity). Enqueue.
3. **Fetch authoritative transaction details server-side** via `getTransaction`.
4. Check: provider and merchant account, providerRef and internal order ref, expected amount and currency, authoritative status.
5. In one DB transaction with row lock on the attempt: apply status by precedence (SUCCEEDED is terminal for collection), write ledger entries with unique source-event IDs, emit order events.
6. Repeated callbacks are no-ops: no duplicate charges, ledger entries or payouts.

### 7.4 Late and conflicting results
- Late SUCCESS after order CANCELLED or payment EXPIRED → `Case` of type RECONCILIATION (§16.2) + refund flow. Never silently re-open the order.
- Mismatched amount/currency/reference → RECONCILIATION case, never SUCCEEDED.

### 7.5 Refunds
- Each refund is its own `Refund` record with its own status: `REQUESTED → APPROVED → SUBMITTED → SUCCEEDED | FAILED` (FAILED → MANUAL_FINANCE case). Fields: order, payment attempt, amount, currency, reason, requested by, approved by (respecting money limits, §16.25), provider reference, idempotency key.
- Several partial refunds per payment are allowed; their total can never exceed the captured amount.
- The order's payment status (§5.3) is derived: REFUND_PENDING while any refund is in progress, PARTIALLY_REFUNDED or REFUNDED when they succeed.
- Cash orders: refunds go to mobile money, customer credit or cash at a pickup point, chosen by support.

### 7.6 Capabilities
Each provider declares `{ collect, statusQuery, refund, partialRefund, payout, callbackVerification }`. If an operation is unsupported, create a `Case` of type MANUAL_FINANCE (§16.2) — **never return simulated success**.

### 7.7 Aurelius Pay — ready for the future, never required
Yetari must work **fully without Aurelius Pay**, and Aurelius Pay must be addable later **without changing Yetari's core**. Flag `aureliusPay` (+ sub-switches per capability), OFF until its integration passes the readiness checklist below.

**Where Aurelius Pay can plug in (all through existing interfaces)**
| Use | Yetari interface | Notes |
|---|---|---|
| Customer pays orders, rides, bookings, invoices | `PaymentProvider.initiateCollection` (§7.1) | Same verification, idempotency and webhook rules as any provider (§7.2–7.4) |
| Pay by a relative / diaspora (§16.53, §18.2) | Same provider in the capability matrix | Only for countries/currencies it really supports |
| Refunds | `refund` capability (§7.5) | Refund to the original Aurelius Pay payment |
| Payouts to merchants, riders, drivers, technicians, partners | `payout` capability (§8.4) | Instant payouts when supported (§18.8) |
| Driver commission top-ups (§17.7) and partner subscription invoices (§18A.5) | collection | Recurring charges only with explicit authorisation |
| Settlement and statements | statement import (§16.33) | Own clearing account `PROVIDER_CLEARING:AURELIUS_PAY` |
| Wallet balance shown in Yetari | optional read-only `getBalance` capability | Display only; the balance belongs to Aurelius Pay |
| Cashback / promotions for paying with Aurelius Pay | Pricing center promotions (§16.38) with funding source | Clearly labelled; no hidden price differences between methods (§18.13.4) |
| "Link my Aurelius Pay account" | OAuth-style account linking with consent | No sharing of Yetari data beyond what the user approves |

**Rules**
- **Separate companies, separate books**: Aurelius Pay's customer balances live in Aurelius Pay's licensed systems, never in Yetari's ledger. Yetari only records payments, refunds, payouts and settlements like for any provider. Yetari never holds stored value on Aurelius Pay's behalf.
- **Regulation first**: stored-value wallet features require the e-money authorisation in the CEMAC zone (BEAC/COBAC rules, confirmed by a lawyer) **before** being switched on (§18.11); until then only promo credit/cashback as non-withdrawable Yetari credit.
- **Data protection between the two companies**: data sharing only with the user's consent and a data-sharing agreement; no automatic transfer of Yetari purchase history to Aurelius Pay.
- **Fair treatment**: Aurelius Pay appears like other methods; default choice stays the customer's. Any preferential fee or cashback is a declared promotion.
- **No lock-in**: switching Aurelius Pay off hides it immediately (§16.52); in-progress payments, refunds and payouts finish normally; customers can use other methods; nothing else breaks.
- **Integration readiness checklist** (signed off before ON): sandbox available; API contract and webhook signature documented; authoritative status query; refunds and payouts tested; settlement report format agreed; capability matrix filled; reconciliation tested over at least 2 weeks in staging; legal authorisation documents attached; support escalation contacts; incident procedure.
- A **mock Aurelius Pay provider** exists in dev/staging from Phase 2 so the integration path is tested continuously even before the real API exists (contract tests).

### 7.8 Changing the payment method after ordering
**Where the customer changes it**: on the order/ride/booking screen → **« Changer le moyen de paiement »**, and from Paramètres → Moyens de paiement for the default (§2C.2). Before confirmation the choice is always free (§16.31).

**Cash is only possible where §7.9 allows it.** **Allowed changes** (cut-off points configurable in the Rules center, §16.39; each change re-shows the payment summary if the amount or any method-specific fee changes, and must be accepted):
| From → To | Allowed? | Until when | What happens |
|---|---|---|---|
| Cash → MoMo / Orange Money / card / Aurelius Pay / pay by a relative | **Yes** | Until handover (delivery code entered), ride completion, or collection/check-in | New payment attempt; when **SUCCEEDED**, the cash expectation is cancelled and the rider/driver sees **0 à encaisser**. |
| Online attempt **FAILED / EXPIRED** → another online method | **Yes** | Until the order's payment deadline | New attempt with a new idempotency key (§5.3). |
| Online attempt **FAILED / EXPIRED** → cash | **Yes, if** cash is allowed for this service and the customer's trust level (§16.47) | Before the order is placed/dispatched (mobile-money orders can't start without payment, §5.3) | Cash expectation created; summary re-accepted. |
| Online attempt **PENDING** → anything | **No, wait** | — | "Un paiement est déjà en cours": wait for the result, or cancel the attempt if the provider supports cancellation; never two concurrent attempts (§16.53). |
| Online **SUCCEEDED** → cash or another method | **No** | — | A paid order is not re-paid. Only support can, in exceptional cases, refund (§7.5) and request a new payment, with the customer's consent recorded. |
| Pay at restaurant/hotel/technician → online | **Yes** | Until collection, check-in or job completion | Same as cash → online. |

**Rules**
- **No split payments in V1** (one method pays the full balance); split payment needs its own future flow.
- **Riders and drivers** always see the current amount to collect from the server; while an online attempt is PENDING at handover, their app shows **« Paiement en cours — patientez »** and blocks cash collection until the attempt succeeds, fails or times out (config, e.g. 3 min), then falls back to cash if allowed. Offline: amount marked as possibly outdated (§16.53).
- **Rides**: a cash ride switched to online and paid → the platform collects; the driver's earnings go to `DRIVER_PAYABLE` instead of commission owed (§17.7). Paying online after the ride ended is also allowed until a deadline.
- **Scheduled orders and bookings**: changes allowed until their cut-off (§16.24).
- Every change is logged in the order's PAYMENT audit trail (§5.6) with actor, from/to method and time; ledger events (cancelled cash expectation, new payment) have unique source IDs.
- Support/admin can change the method **on the customer's behalf only with recorded consent** (§16.25 permissions).

### 7.9 Cash eligibility policy (overrides any other mention of cash in this spec)
Default rules, all configurable per country/city/service in the Rules center (§16.39) so they can be changed later without code:
| Service | Cash allowed? | Who receives the cash |
|---|---|---|
| **PICKUP** (customer collects at the store) | **Yes** — "Payer sur place" | Merchant (commission → `MERCHANT_COMMISSION_RECEIVABLE`, §16.24) |
| **DINE_IN**, hotel stay, clinic appointment (customer goes to the partner) | **Yes**, if the partner accepts it | Partner (same mechanism) |
| **Delivery** (food, groceries, shops, pharmacy), **parcels**, **errands**, **gas**, **seller deliveries** | **No** — online only: **prepaid** at order (default), or **pay-at-door online** by mobile money (payment request sent when the rider arrives; handover only after SUCCEEDED) for customers meeting the same kind of trust thresholds as ride cash (completed paid orders, no recent failed deliveries, no flags) | — |
| **Technician visits** | **No** by default (online, incl. mobile money on site after the job) | — |
| **Rides** | **Only for eligible customers** (below); otherwise online | Driver (keeps fare, owes commission, §17.7) |

**Ride cash eligibility** (evaluated at each booking, explained to the customer):
- Minimum number of **completed rides paid online** (e.g. ≥ 3), **passenger rating** from drivers ≥ threshold (e.g. 4.3), no unpaid debt (no-show/cancellation fees, §17.6), no recent no-shows or payment disputes above limits, no customer flag WATCH/RESTRICT/HOLD (§16.47), account age and verified phone.
- Eligibility can be lost automatically (e.g. after a no-show or a bad rating trend) and regained; the customer sees why: *« Le paiement en espèces sera disponible après 3 trajets réussis »*.
- Optional: drivers may choose in their settings whether they accept cash rides (§2C.4); matching respects it.
- Thresholds in the Rules center; changes audited.

**Consequences**
- No cash custody for delivery riders by default: `RIDER_CASH_CUSTODY`, remittance and change float (§8.2, §16.45) stay implemented but **inactive** unless cash on delivery is re-enabled for a city. Change handling (§16.45) applies to merchants (pickup) and drivers (rides).
- Mobile money at the door: if the payment is PENDING the rider waits (§7.8); if it fails, the customer can retry or use another online method or pay by a relative (§16.53); otherwise failed-delivery rules apply (§16.27).
- The payment summary (§16.31) shows which methods are available and why cash isn't offered.

## 8. Ledger, cash and payouts
### 8.1 Append-only ledger
`LedgerEntry`: entryId, journalId, accountId, amountMinor (signed), currency, countryCode, sourceType, **sourceEventId (unique per journal purpose)**, createdBy, createdAt. Journals balance to zero per currency. Corrections only by reversal or adjustment entries. No updates or deletes.

Accounts (per currency): `RIDER_CASH_CUSTODY:{riderId}`, `MERCHANT_PAYABLE:{merchantId}`, `MERCHANT_COMMISSION_RECEIVABLE:{merchantId}`, `RIDER_PAYABLE:{riderId}`, `RIDER_CHANGE_FLOAT:{riderId}`, `PLATFORM_COMMISSION`, `PROVIDER_FEES:{provider}`, `PROVIDER_CLEARING:{provider}`, `CUSTOMER_REFUNDS`, `CUSTOMER_CREDIT`, `CUSTOMER_DEPOSITS:{depositType}`, `TAX_PAYABLE:{taxCode}`, `PARTNER_SERVICE_PAYABLE:{partnerId}`, `TECHNICIAN_PAYABLE:{technicianId}`, `SUBSCRIPTION_REVENUE`, `PARTNER_SUBSCRIPTION_RECEIVABLE:{billedEntityId}`, `BOOKING_FEE_REVENUE`, `ADJUSTMENTS`, `ROUNDING`, and for rides `DRIVER_PAYABLE:{driverId}`, `DRIVER_COMMISSION_RECEIVABLE:{driverId}`, `PASSENGER_RECEIVABLE:{userId}` (§17.7).

### 8.2 Cash tracking — four separate figures
- **Expected**: created with a cash order (`CashExpectation`, not a ledger entry).
- **Collected**: ledger entry only when the rider confirms collection at handover.
- **Remitted and verified**: when finance verifies the remittance.
- **Outstanding** = collected − verified remittances + authorised signed adjustments.

Cash collected is **not** rider earnings. Riders over a configurable cash limit get no new cash jobs.

### 8.3 Payout eligibility
A payable can be paid only if: delivery completed; cash reconciled **or** provider-settled funds confirmed available (a collection callback alone is not enough — track `Settlement`); no dispute or refund hold; not previously paid (unique payable→payout link).

### 8.4 Payout lifecycle (tracked separately)
`DRAFT → APPROVED (finance) → SUBMITTED (provider ref stored) → CONFIRMED → RECONCILED`, or `FAILED` → MANUAL_FINANCE case. Idempotency key required.
