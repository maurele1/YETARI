# Yetari spec — Acceptance tests, launch scenarios, expansion gate

## 14. Acceptance tests (must exist and pass)
- Repeated requests do not duplicate orders or charges.
- Wrong amount, currency or reference cannot confirm payment.
- PENDING and FAILED mobile payments block fulfilment.
- Cash custody and rider earnings stay separate (when cash on delivery is enabled).
- Unreconciled cash blocks payout (pickup/on-site cash and driver commission included).
- Two riders cannot obtain the same assignment (concurrency test).
- Wrong, expired or reused delivery codes fail.
- Paid cancellations and late callbacks enter refund/reconciliation.
- Parcel orders bypass merchant preparation.
- Pharmacy orders respect prescription approval and customer confirmation of changes.
- Roles cannot access unauthorised records (API and WebSocket).
- Out-of-zone addresses are rejected.
- French and English cover complete user journeys and error messages.

## 14A. Launch scenarios (must pass on real devices before any public launch)
Run end-to-end on **separate real Android phones** (customer, rider, driver, merchant) plus the admin dashboard, on staging, with weak-network simulation. Each scenario is automated where possible (E2E suite) **and** run manually once, with evidence (screen recordings, ledger extracts, logs) saved in `docs/launch-evidence/`.
1. An order survives connection loss (during checkout, payment, acceptance, handover) without duplication.
2. Pending or failed Mobile Money blocks fulfilment.
3. Duplicate and late payment callbacks produce correct financial records (no double ledger entries; late success → reconciliation + refund).
4. A pickup order paid in cash at the store records the merchant commission receivable and blocks related payout netting until reconciled; a pay-at-door delivery is not handed over until mobile money SUCCEEDS; delivery never offers cash.
5. A driver in Both mode cannot accept conflicting assignments.
6. A self-pickup order completes without creating a delivery assignment.
7. A scheduled order handles a closed merchant or an unavailable provider (§16.24).
8. Stock changes and substitutions produce the correct final charge or refund.
9. A wrong delivery handover code or ride-start PIN is rejected.
10. A cancelled order or trip releases the correct stock, assignment and financial holds.
11. Another user cannot access private orders, tracking or prescriptions (API and live subscriptions).
12. All five products show **consistent records** for the same order/ride/payout (status, amounts, timestamps) across separate devices and the admin dashboard.
Plus: SOS reaches the on-duty safety person and escalates if unacknowledged; payout account change triggers cooling-off; backup restore and API rollback rehearsed.
The launch decision is recorded with the evidence and signed off by the Owner.

## 15. Expansion gate
A new country/city is enabled only after the Cameroon pilot meets founder-defined operational and financial criteria (e.g. on-time rate, cash reconciliation accuracy, unit economics per order) and the new market has its configuration, payment arrangements and operations ready.

### 16.40 Acceptance tests for §16
- Tax lines match config; receipts and invoices are immutable; refunds create credit notes.
- An open dispute blocks payout of the related payables; merchant/rider charges require FINANCE approval.
- Required modifier groups are enforced; option prices are in the snapshot.
- Paused/closed stores cannot receive orders; missed-order auto-pause works.
- Riders with unapproved or expired documents receive no offers.
- Customer phone number is not returned to rider/merchant after the order ends.
- Expired quotes or changed prices force a new quote.
- Tips go 100% to rider payable; surcharges are itemised and capped.
- One rating per order per target; ratings only after delivery.
- Every privileged admin action appears in the audit log.
- Forced-update screen appears below the minimum app version.
- Account deletion anonymises personal data and keeps financial records.
- Eligibility: age 20 fails MIN_AGE_21; age 35 without BEPC fails EDUCATION_OR_AGE; age 45 without BEPC passes; age 65 without BEPC fails; BEPC holder aged 25 passes.
- A waiver needs two approvers, a reason, and appears in the audit log; an expired waiver blocks dispatch.
- GOVERNMENT rules cannot be waived unless marked waivable with a legal reference.
- Changing a rule set re-evaluates affected applicants and partners.
- Two simultaneous orders for the last unit: only one succeeds (no overselling); cancellation releases stock.
- Stock quantity always equals the sum of stock movements; adjustments require a reason.
- Merchant staff can only do what their permissions allow, only for their stores.
- Only in-stock variant combinations can be ordered; DRAFT/ARCHIVED products are never visible to customers.
- CSV import with errors applies nothing until the merchant fixes or confirms.
- Missing-item ChangeRequest applies the customer's chosen default on timeout and adjusts payment correctly.
- Restricted products are not visible until approved.
- ZONE_TO_ZONE: a trip from Akwa to Bonamoussadi gets the matrix price; HYBRID falls back to distance for pairs without a price; quotes record the matrix version.
- Card payments: no card number ever reaches our servers or logs; saved cards are tokens only.
- Bank transfer is confirmed only after matching reference and amount.
- Dispatch: among candidates within the comparable-distance window, the higher-rated one with fewer complaints gets the offer; a much farther high-rated one does not.
- A partner with 3 ratings averaging below threshold is flagged; "marked delivered but not delivered" puts the partner on HOLD and they get no offers until a reviewer clears it.
- PIN login is refused on an untrusted device and locked after N wrong tries; email code sign-in works.
- ID camera capture + liveness + face match produce PASSED / FAILED / NEEDS_REVIEW; manual review can decide NEEDS_REVIEW cases; no face processing without recorded consent.
- Zone polygons drawn in the admin map are used immediately by quotes and dispatch.
- Offers never contain the exact customer pin, name or phone; after acceptance the assigned partner gets the exact pin/zone, landmark and navigation link; after the job ends they no longer can.
- A zone-only address shows the zone outline and triggers the call prompt on entering the zone.
- Customer live location reaches only the assigned partner and stops when the job ends.
- The Navigate button passes the correct coordinates to the external navigation app.
- A staff member without a permission gets 403 from the API and doesn't see the menu; scope limits them to their country/city.
- Removing or suspending a staff member logs them out of all devices immediately; access with an end date expires on time.
- A person cannot approve their own payout, waiver, price change or large refund; refunds above the position limit require a higher approver.
- The last Owner cannot be removed; granting Owner/Finance needs Owner confirmation; staff sign-in requires two-step verification.
- Cancellation at each stage applies the configured fee, refund, compensation and stock release, with ledger entries.
- Each exception in §16.27 follows its automatic path and timer; no order stays stuck without an owner.
- A MEDIUM order is never offered to a bicycle; a 3-passenger request is never offered to a moto; jobs needing equipment go only to approved partners.
- A service below the partner readiness threshold in a zone is shown unavailable and accepts no new orders; a zone kill switch blocks new orders immediately.
- Refund records have their own status; partial refunds never exceed the captured amount.
- Editing a saved address or a product after ordering never changes the existing order's snapshot.
- A cart cannot contain items from two stores.
- The confirmation screen shows charger, items, beneficiaries and full total; the charged amount equals the shown total; the shown summary is stored with the order.
- A gas deposit is held in CUSTOMER_DEPOSITS, refunded after the empty is returned, and never counted as revenue or merchant earnings.
- Daily reconciliation matches imported provider and bank lines to internal records; every mismatch opens a case; a closed day cannot be edited, only adjusted in an open period.
- A later legitimate webhook (pending → success, success → refund) is applied even though an earlier event for the same payment was processed.
- Address without a reachable contact phone is refused; parcels/rides keep separate pickup and destination contacts.
- With GPS denied, the customer can still place the pin manually and order.
- Quotes use road distance from the routing provider (or flagged fallback), never raw straight-line distance silently.
- Rider location keeps updating with screen locked, Battery Saver on and app in background on the test phones; stale is shown when it stops.
- After reconnecting, apps show the server's current state even if live events were missed; older event versions are ignored.
- No missing translation keys; API errors, notifications, SMS, receipts and support messages exist in fr and en.
- Rides, pharmacy or gas cannot be switched on in a city until its launch checklist is signed off.
- WhatsApp: duplicate incoming messages create one order; free-form messages outside the 24-hour window are blocked and templates used; opt-out stops messages; human escalation creates a case.
- Suspended merchant/partner gets no orders/offers; reactivation requires the review steps; mandatory new training blocks offers after its deadline.
- Vehicle change requires re-approval; payout account change triggers step-up verification, notification and cooling-off before payouts.
- Unacknowledged SOS escalates to backup and then Country manager within configured times.
- Scheduled order with the merchant closed at release time notifies the customer with options and refunds by default.
- Account deletion works in-app and from the public web link.
- Profit: the five layers add up correctly from ledger data and the Costs module; each figure is labelled actual or estimated; replacing an estimate by an actual updates the result and keeps history; shared costs are allocated per the configured rule and totals equal the original costs; break-even and runway calculations are correct on test data.
- AI Insights: master and per-capability switches start/stop processing immediately; only permitted staff see results within their scope; recommendations create drafts only and never apply changes; plain-language questions cannot write data and respect scope; no ID, selfie, prescription, payment or exact personal address data reaches the AI provider; predictions display confidence and past accuracy.
- Pay by a relative: a person in Cameroon or abroad can view and pay an eligible invoice without installing the app; only really supported methods are shown; amount and payee can't be changed via the URL; a paid, revoked or expired link can't pay again; views and message previews trigger no payment; duplicates and late payments are reconciled; a cash payment blocks link payment and a link payment blocks cash collection; medical and account data stay protected on shared pages; refunds go to the effective payer; expired reservations and stock are not silently reactivated; old invoice versions can't be paid; currency estimates are labelled; fr/en work.
- Settings: every product and every user category has a Paramètres section with the §2C items; server-side settings sync across devices; sensitive changes require step-up verification and are audited; essential safety/transactional notifications can't be fully disabled; account deletion is reachable from Settings in every app.
- Languages: language is chosen at sign-up and can be changed anytime in all five products with immediate effect; the server preference drives notifications, SMS, e-mails, receipts and AI replies; a language can't be enabled until 100 % translated and reviewed; adding pt or es requires no code change; missing keys never show raw identifiers.
- Cash policy: cash is never offered for delivery, parcels, errands, gas or technician visits; is offered for pickup/dine-in/hotel/clinic when the partner accepts; is offered for rides only to customers meeting the thresholds, with the reason shown otherwise; losing eligibility after a no-show works; mobile money at the door blocks handover until SUCCEEDED.
- Payment method change: cash → MoMo before handover makes the rider's amount 0 after success and blocks cash collection while pending; a PENDING attempt blocks another change; a SUCCEEDED payment can't be switched; FAILED → cash only when allowed by service and trust level; changes after the cut-off are refused; every change is audited; no split payment possible in V1.
- Aurelius Pay: the mock provider passes the same contract tests as other providers (collection, verification, refund, payout, statements); switching Aurelius Pay off hides it and leaves every journey working; no Aurelius Pay balance is ever recorded as Yetari money; wallet features stay blocked until authorisation is recorded.
- Visual identity: all screens use the design tokens (no hard-coded colours/fonts); the contrast CI check passes; no gold text on light backgrounds; every status has text or icon besides colour; each screen has one primary action; layouts work in fr and en without truncation and with large system font sizes; Inter is bundled.
- Module switches: turning off any single module leaves all other modules' journeys working (switch-matrix tests); dependents are warned/blocked; active jobs finish after a switch-off; apps hide the module without an update; a failing module (simulated outage/overload) does not slow or break the others; maintenance mode on one app leaves the other apps working.
- Security: CI fails on critical vulnerable dependencies or committed secrets; pen-test findings closed before launch; fake-GPS/rooted partner devices are flagged.
- Load: the system meets performance budgets at 10× expected peak.
- Parcels: prohibited contents can't be declared; uninsured claims are capped; insured claims use declared value.
- Cash change: the customer's stated note is shown to the rider; missing change is returned by mobile money or refundable credit; change float is separate from collected cash.
- Outages: a failing payment method is hidden and alternatives offered; SMS failure falls back to WhatsApp/email codes; pending payments are not assumed paid.
- Customer risk: new customers exceed the cash limit → prepayment required; repeated fake cash orders disable cash; customer HOLD blocks ordering until review.
- Age-restricted items cannot be handed over without the rider/staff ID check.
- iOS customer app and web ordering complete an order end-to-end.
- Rules center: every rule in the registry appears in admin and takes effect without a code change; scheduled rule changes apply at their effective time; out-of-range values are blocked; second approval and rollback work; CI fails if code uses an unregistered business constant; locked protections have no admin control and cannot be loosened below their floors.
- Pricing center: every price type in §16.38 is editable in admin and used by quotes without a code change; a scheduled price change applies exactly at its effective time; accepted quotes and existing orders are unchanged; changes above the threshold need a second approver; rollback restores the previous version; out-of-range prices are blocked; each quote records rule versions; admin edits to merchant product prices notify the merchant and are audited; a search of the codebase finds no hard-coded prices or fees.
- Linked transport (§16.37): pickup and dining reject unavailable or closed-hour slots; competing bookings cannot overbook stock or seating; the transport offer appears immediately after an eligible order; declining transport leaves the order valid; pending merchant confirmation does not create an unauthorised ride; repeated taps/retries create one booking; suggested departure times calculate correctly; pickup-location changes produce the correct updated quote; expired quotes require a valid replacement; a scheduled ride never shows a driver as assigned before assignment; Both-mode providers cannot obtain conflicting assignments (including scheduled-commitment overlaps); delivery-only riders cannot receive passenger trips; pickup and dining create no delivery assignment or delivery fee; merchant time changes trigger coordinated customer choices; food and ride cancellations/refunds remain financially separate; cash orders can use the feature; another customer cannot access the linked bookings; all five products stay consistent on separate devices; the complete workflow works in French and English.
- Self-pickup orders never reach dispatch; COLLECTED requires the correct pickup code; no-show after hold time cancels, restocks and applies the configured fee.
- Cash paid at pickup creates merchant commission receivable, not rider cash custody.
- Scheduled slots respect opening hours, holidays and slot capacity; bookings outside min/max advance are refused.
- A scheduled order reaches the merchant and dispatch at the right time and arrives within the slot.
- The most specific ServiceFeeRule applies (merchant over merchant type over city); a fee of 0 or a discount works; price changes after booking don't change an unchanged scheduled order.
