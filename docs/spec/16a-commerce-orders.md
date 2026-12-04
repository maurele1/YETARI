# Yetari spec — Commerce: stores, catalogue, quotes, fees, scheduling, dine-in, cancellations, exceptions
Part of **§16. Core completeness (built in Phases 1–2)** — these are part of the core product, not optional growth features. Section numbers are global; see the index in CLAUDE.md.

### 16.1 Taxes, receipts and invoices
- Country config gets a `taxes` list: `code`, `rateBps`, `appliesTo` (ITEMS | DELIVERY_FEE | SERVICE_FEE | COMMISSION | SUBSCRIPTION), `pricesIncludeTax` (bool), plus the company's tax registration number. Never hard-code rates.
- Cameroon: VAT standard rate currently 19.25% (VAT + additional council tax). **Which lines it applies to and whether menu prices include it must be confirmed by a Cameroonian accountant before launch**, then entered as config.
- The pricing service computes tax lines; quotes, orders and receipts show them. Ledger account `TAX_PAYABLE:{taxCode}` per currency.
- **Customer receipt** for every delivered order: line items, options, fees, tip, taxes, discounts, payment method, order ID — in app, as a shareable link, and as a downloadable PDF (fr/en).
- Terminology: a **tax invoice / statement** (this section) is the fiscal document; a **payable `Invoice`** (§16.53) is a bill still to be paid (e.g. a partner subscription period, a booking). Both share the sequential numbering rules.
- **Merchant tax invoices** for platform commission and fees, monthly. Invoice numbers are sequential per country and immutable. Refunds/corrections produce **credit notes**, never edits.

### 16.2 Cases: support, disputes, reconciliation
- One `Case` model with `type`: SUPPORT, DISPUTE, RECONCILIATION, MANUAL_FINANCE (this replaces separate ReconciliationCase/ManualCase tables). Fields: owner, priority, SLA due time, linked order/payment/payout, evidence (private files), internal notes, full history.
- Support case categories: MISSING_ITEM, WRONG_ITEM, DAMAGED, LATE, NOT_DELIVERED, PAYMENT_ISSUE, RIDER_BEHAVIOUR, MERCHANT_BEHAVIOUR, OTHER. Customer can open a complaint within a configurable window after delivery (e.g. 24h) with photos.
- Status: OPEN → INVESTIGATING → RESOLVED | REJECTED, with reason.
- Resolution options: full/partial refund (§7.5), customer credit (non-withdrawable, liability account `CUSTOMER_CREDIT`), redelivery.
- **Fault attribution**: MERCHANT | RIDER | PLATFORM | CUSTOMER | NONE. Charging a merchant or rider is an adjustment entry against their payable, approved by FINANCE, never automatic.
- An open dispute places a **hold** on the related payables (§8.3) until resolved.

### 16.3 Catalogue options and store status
- `ModifierGroup` (name fr/en, required/optional, min/max selections) and `Modifier` (name fr/en, `priceDeltaMinor`, in-stock). Example: Size (required, 1), Sauce (optional, max 2), Extras.
- Order items store an **immutable snapshot** of product name, selected options and prices.
- Store status: OPEN | BUSY (adds extra prep minutes) | PAUSED (temporarily not accepting) | CLOSED. Weekly opening hours + holiday/exception dates.
- Merchant who misses N orders in a row (config) is auto-paused and support is alerted.

### 16.4 Ratings
- After DELIVERED, the customer can rate the **merchant** and the **rider** separately (1–5 stars + quick tags + optional comment) within a window. One rating per order per target.
- Riders can flag a customer (internal only, never shown to the customer).
- Merchants can reply publicly. Support can hide abusive comments with an audited reason.
- Ratings feed rider score (§18.8) and the merchant dashboard (§18.9).

### 16.7 Quotes and price snapshots
- `Quote`: id, expiresAt (config, e.g. 10 min), snapshot of items, options, fees, surcharges, taxes, discounts, total.
- Order creation requires a valid, unexpired quote. If expired, or any price/availability changed, the server returns a new quote and the customer must reconfirm.
- Orders store the snapshot permanently, including pickup and drop-off address snapshots (pin, landmark, zone, contact name); later edits to menus, prices or saved addresses never alter past orders.

### 16.8 Fees and tips
- Fee rules per zone: delivery fee by distance band or by neighbourhood-to-neighbourhood price (§16.16), **small-order fee** below a minimum basket, service fee, and **surcharges** (RAIN, NIGHT, PEAK) that operations can switch on per zone with start/end time and reason (audited, §16.11). Caps on total surcharges.
- Every fee is itemised before the customer confirms.
- **Tips**: optional at checkout or within a window after delivery. 100% goes to the rider (`RIDER_PAYABLE`), never commissioned. For eligible cash rides, a tip may be added to the cash fare (recorded as a declared tip).

### 16.9 Customer convenience
- Reorder from past orders (re-quoted at current prices), favourite merchants, search across merchants and items (accent-insensitive, fr/en).
- **Proof of delivery photo**: optional by default, required by config for parcels and for orders handed to someone other than the recipient.

### 16.15 Stores and catalogue management (all merchant types)
**Merchant structure**
- `Merchant` (the business: legal name, owner, tax ID, payout account, verification status) → one or more `Store` (a physical location/branch with its own address, zone, hours, status and stock). Payables are per merchant; stock and orders are per store.
- Merchant types: RESTAURANT, GROCERY, SHOP, PHARMACY (+ GAS_DEPOT and SELLER in §18). Store categories for browsing: Restaurants, Supermarché/Épicerie, Mode, Beauté & cosmétiques, Électronique & téléphones, Maison & cuisine, Bébé & enfants, Quincaillerie, Sport, Librairie & fournitures, Autres — editable list in config.
- **Merchant staff permissions** (set by the owner): ORDERS, CATALOGUE, STOCK, PRICES, PROMOTIONS, FINANCE_VIEW, STAFF_ADMIN — scoped per store.

**Store page**
- Logo, cover photo, name, description (fr/en), category, address, opening hours and holidays, status (§16.3), minimum order, average preparation time, delivery zones served, return/exchange policy text, rating, "verified" badge after admin verification.

**Products**
- `Product`: name and description (fr/en), category, brand (optional), status DRAFT | ACTIVE | ARCHIVED, **up to 8 photos** (first = main), tags, weight and **size class** (SMALL | MEDIUM | LARGE | BULKY) used for delivery pricing and vehicle choice, prep time override, age-restricted flag, prescription flag (pharmacy only).
- `Variant` for products with options like size/colour/capacity (up to 3 option types, e.g. Taille × Couleur). Each variant has its own SKU, optional barcode, price, optional photo and stock. Simple products have one default variant.
- Restaurant-style modifiers (§16.3) remain available for food.
- **Prices**: price per variant in amountMinor; optional **sale price** with start/end dates (shown as "was X, now Y" only if the previous price was genuinely in effect); price history kept for audit.
- **Photos**: uploaded from phone camera or gallery; validated (type/size), compressed, auto-resized to thumbnail/medium/large; stored in the public bucket; first photos of new stores pass moderation.

**Stock (inventory)**
- Per variant per store: `trackInventory` on/off. Off = simple "in stock / out of stock" toggle (typical for restaurants). On = quantity.
- `StockMovement` append-only log: RECEIVED, ADJUSTED (reason required), RESERVED, RELEASED, SOLD, RETURNED. Current quantity = sum of movements (with a cached value kept in sync in the same transaction).
- **No overselling**: stock is reserved atomically when an order is PLACED (conditional update, fails if not enough), converted to SOLD at pickup, released on cancellation/failure.
- Low-stock threshold per variant → alert to merchant. Out-of-stock variants are hidden or shown as unavailable (store setting).

**Merchant tools**
- Add, edit, duplicate, archive and delete (only if never ordered; otherwise archive) products from the phone or web portal.
- **Bulk tools** (web portal): CSV/Excel import and export of products, variants, prices and stock; bulk price change (% or fixed); bulk stock update; bulk activate/archive. Imports show a preview with errors before applying.
- Quick stock/price edit list on mobile for daily updates.
- Barcode scan (camera) to find a product or update stock.
- Reports: sales by product/variant, low stock, best sellers, stock value.

**When an item is missing during preparation**
- Merchant marks the item unavailable and may propose a substitute → `ChangeRequest` sent to the customer (accept substitute / remove item / cancel order) with a response timeout (config) and default action chosen by the customer at checkout. Price differences produce an extra payment or partial refund. This same mechanism is used by pharmacies (§5.5).

**Rules and moderation**
- Configurable **prohibited and restricted items** list per country (e.g. weapons, counterfeit goods, unlicensed medicines; alcohol/tobacco only if allowed and age-checked). Products in restricted categories need admin approval.
- Customers can report a product; admin can unpublish with an audited reason (§16.11).
- Merchants accept the merchant terms (versioned, §16.13) before their store goes live.

**Customer side**
- Browse by store category, store page, product page with photo gallery, variant picker (only in-stock combinations selectable), sort and filters (price, category, brand, in stock), search across stores and products (§16.9), "add to cart" per store (v1: one store per order).
- Retail returns/exchanges: requested through the case system (§16.2) within the store's return window; return pickup by rider as a reverse parcel; refund only after the merchant confirms receipt.

### 16.16 Pricing by distance or by neighbourhood (deliveries and rides)
- Admin chooses a **pricing mode** per city × service (delivery type or ride class):
  - `DISTANCE` — base + per km (+ per minute for rides) + minimum, as in §16.8 / §17.5.
  - `ZONE_TO_ZONE` — fixed price from one neighbourhood (quartier) to another, e.g. Akwa → Bonamoussadi = X FCFA.
  - `HYBRID` — use the neighbourhood price if one is defined for that pair, otherwise distance pricing.
- Neighbourhoods are **pricing zones** (PostGIS polygons drawn on the admin map, §16.22), separate from delivery/operating zones.
- `ZonePriceMatrix`: origin zone × destination zone × service/class → price (amountMinor), optional direction-specific prices (A→B ≠ B→A), effective-from/to dates, version number. Same-neighbourhood price supported.
- Admin tools: edit the matrix in a grid, copy from another service/class, bulk import/export CSV, preview the price for any two points on the map, see which pairs have no price.
- Surcharges, small-order fee, surge caps, taxes and tips still apply on top, itemised (§16.8, §17.5).
- Every price change is versioned and audited (§16.11); quotes store which mode, matrix version and rule produced the price.

### 16.24 Scheduling and self-pickup ("Je récupère moi-même")
**Schedule anything** — every service can be booked now or for later (flag `scheduling`, per service):
- Restaurant, grocery, shop and pharmacy orders (delivery or self-pickup), parcels, errands, gas, and rides (§17.10).
- Customer picks a date and a time slot. Slots are generated from merchant opening hours/holidays, preparation time, and slot capacity (max orders per slot per store, config). Rides/parcels use the city's operating hours and minimum advance time.
- Minimum and maximum advance booking (e.g. 30 min to 7 days), cancellation and change cutoff, all configurable.
- Payment: mobile money/card charged at booking (or authorised if the provider supports it); cash allowed for scheduled orders only if config allows.
- Merchant sees scheduled orders in an "À venir" list and receives them automatically at `scheduledFor − (prep time + buffer)`; dispatch starts relative to prep and travel time so the delivery or ride arrives on time.
- Reminders to customer, merchant and (for rides) driver before the slot. If a scheduled ride finds no driver in time, the customer is warned early with options.
- **If the merchant is closed or paused at release time** (holiday added after booking, auto-pause): customer notified immediately with options — choose another slot, switch to a similar store (new quote), or cancel with full refund; default if no answer: cancel + refund. Merchants cannot close a slot that has bookings without handling them first.
- **If no provider is available for a scheduled job**: dispatch starts early (config lead time); if still unassigned at T-X minutes → ops alert and manual dispatch; customer told early, with options to wait, self-pickup, reschedule or cancel free.
- Price is quoted at booking with the rules in force for the scheduled time (e.g. night surcharge); the quote is kept even if prices change later, unless the customer changes the order.

**Self-pickup (click & collect)** — `fulfilmentMethod = PICKUP`, for any merchant type that enables it:
- Customer orders and pays (or chooses pay at pickup if allowed), then picks "now" or a scheduled slot. Store address, map and Navigate button (§16.23) shown to the customer.
- Merchant prepares as usual and marks READY_FOR_PICKUP; customer is notified with the **pickup code**. Staff enter the code to complete (COLLECTED). Pharmacy pickups may also require ID check for prescription items.
- **Hold time** (config per merchant type, e.g. 30 min for hot food, 3 days for shop items) with reminders; after it, no-show handling: cancel, restock (§16.15 stock release), and refund minus a no-show fee if configured.
- Cash paid at pickup is the **merchant's** cash: the platform commission becomes `MERCHANT_COMMISSION_RECEIVABLE:{merchantId}`, netted against the merchant's payables in a visible journal (§8).

**Prices set from the admin side**
- `ServiceFeeRule` for self-pickup and for scheduling, with scope: country → city → merchant type → specific merchant (most specific wins), and per service for rides/parcels.
- Each rule: fixed amount and/or percentage, minimum/maximum, can be **0** (free) or a **discount** (negative, to encourage pickup), effective dates, version. Examples: self-pickup fee 0 FCFA, scheduling fee 200 FCFA, scheduled ride premium 10%.
- No-show fee and hold time are set in the same admin screen.
- Every change is versioned and audited (§16.11); quotes record which rule applied; fees are itemised and taxed per §16.1.

### 16.26 Cancellation rules by stage
One configurable `CancellationPolicy` per country × service. Every cancellation records actor, stage, reason, fee, refund and compensation, and is audited. Defaults to be confirmed by the founder:

**Deliveries (food, grocery, shop, pharmacy)**
| Stage | Customer cancels | Merchant cancels/rejects | Rider drops | Support |
|---|---|---|---|---|
| Before merchant acceptance | Free, full refund | Allowed with reason; full refund; counts in merchant reliability | — | Any reason |
| Accepted / preparing | Allowed only within a short window (config) or with fee; merchant compensated for food already prepared (config %) | Only with reason (out of stock, closed); full refund; reliability penalty | — | Yes, decides fault (§16.2) |
| Ready, rider assigned, not picked up | Fee = item cost (prepared) + part of delivery fee; rider gets a cancellation compensation | Exceptional only, full refund | Rider releases job → re-dispatch; counts in rider metrics/flags | Yes |
| Picked up / on the way | Not cancellable by customer; becomes refused delivery → return flow (§16.27) | No | Rider cannot drop; incident flow if accident/breakdown | Yes, with return/refund decision |
| Self-pickup ready | Allowed until hold time; fee per config | — | — | Yes |
| Scheduled order | Free until cutoff (§16.24), then rules above | — | — | Yes |

**Parcels**: free before pickup; after rider arrives at sender → small fee; after pickup → cancellation becomes return to sender with return fee.

**Rides** (§17.6): free within grace period after assignment; fee after; no-show fee after waiting time; once IN_PROGRESS the passenger can **end the ride early** (fare for distance/time travelled, minimum fare applies); driver cancellation counted in metrics/flags. Safety-related cancellations (SOS, incident) are always free and open a SAFETY_INCIDENT case.

**Stock and money effects**: every cancellation releases reserved stock (unless the item was consumed/prepared), triggers refunds via §7.5, and writes ledger entries for fees and compensations with unique source-event IDs.

### 16.27 Exception handling catalogue
Each exception has an owner, a timer, an automatic first action, a customer message (fr/en) and an escalation path. Configurable timers.
| Exception | Automatic handling | Escalation / outcome |
|---|---|---|
| Merchant rejects order | Customer notified, full refund, suggest similar stores | Repeated rejections → merchant reliability flag |
| Merchant doesn't respond | Reminder + call alert after X min | Auto-cancel + full refund; merchant auto-pause (§16.3) |
| No rider/driver found | Radius expansion, then manual queue with ops alert (§9, §17.8) | Offer customer: wait, self-pickup (if allowed), or cancel free with full refund; rides → NO_DRIVER_FOUND |
| Wrong or unclear address | Partner calls/messages customer; customer can move pin (§16.23) | Re-price if materially different (ChangeRequest); otherwise failed delivery |
| Recipient unreachable | Call attempts + wait timer at drop-off | Failed delivery → return to merchant/sender; customer charged delivery (+ return fee if configured); perishable food not returned, customer not refunded for it unless platform/merchant fault |
| Failed handover (wrong/expired delivery code) | Limited retries; customer can regenerate code in app | Support verifies by call/photo/GPS; override with reason (audited) |
| Damaged or wrong goods at delivery | Customer may refuse item at the door (photo required) | Case (§16.2): refund/redelivery; fault to merchant/rider; return flow |
| Missing item reported after delivery | Complaint within window with photo | Case: partial refund or credit; fault attribution |
| Item out of stock during preparation | ChangeRequest with substitute/remove/cancel (§16.15) | Default choice on timeout |
| Store closes / problem after acceptance | Merchant marks issue | Full refund; reliability penalty |
| Rider/driver accident, breakdown or emergency | SOS / incident button; job paused | Ops reassigns a new partner (handover point) or cancels with full refund; safety case; partner not penalised for genuine incidents |
| Payment fails after placement (mobile money reversed, chargeback) | Hold related payouts | RECONCILIATION/DISPUTE case (§7.4, §16.17) |
| Customer reports not delivered but marked delivered | Partner HOLD (§16.19) | Investigation with code log, GPS, photo |
| Returns (shop items) | Return request in window (§16.15) | Reverse parcel pickup; refund after merchant confirms receipt |
| Lost item in a ride | Lost-item case (§17.9) | Connect passenger/driver without numbers; optional return trip fee |
| App offline / partner loses connection mid-job | Last known state kept; job not reassigned for X min | Then ops contacts partner; reassign if needed |

### 16.30 One merchant per order (and future multi-merchant design)
- Launch rule: a cart and an order belong to **one store**. Adding an item from another store asks the customer to start a new cart.
- Before multi-merchant orders are enabled (flag `multiMerchantOrders`, off), this design is required: a parent `Order` with one **merchant sub-order** per store, each with its own acceptance, preparation, stock reservation, delivery fee (or combined fee rule), handover code, cancellation, refund, ChangeRequests and payout; dispatch either one rider collecting from several stores (batching rules, §18.8) or separate riders; the customer sees one checkout and per-store tracking.

### 16.37 Scheduled pickup, scheduled dining and linked transport ("Repas + Trajet")
Customers order for **collection** or **dining at a restaurant** at a chosen date and time; immediately after placing an eligible order, Yetari offers an **optional** car or passenger-motorcycle ride to that branch. Built on the existing ordering, scheduling (§16.24), rides (§17), payments and dispatch modules — **no second ride system**. Flags `dineIn`, `linkedRides`, `returnRideSuggestion`; arrival buffers, vehicle categories, scheduling limits and availability configurable by **country, city and branch** (§16.29).

#### 16.37.1 Model
- **Service type stays separate from fulfilment method.** Order type (FOOD, GROCERY, SHOP, PHARMACY…) is unchanged; eligible merchant orders add `fulfilmentMethod = DELIVERY | PICKUP | DINE_IN`.
- **Order** (extended): fulfilment method; requested date/time; **confirmed fulfilment time**; **estimated readiness time**; merchant branch (Store); address snapshots (§16.7); **scheduling-policy snapshot** (cutoffs, hold time, no-show and cancellation terms accepted).
- **DiningReservation**: order + branch; guest count; requested and confirmed arrival times; capacity/table allocation; status `REQUESTED → CONFIRMED | DECLINED | TIME_PROPOSED → CONFIRMED`, then `CHECKED_IN | LATE | NO_SHOW | CANCELLED | COMPLETED`; confirmation, expiry and cancellation records.
- **LinkedTransportPreference**: order/reservation reference; customer pickup address (snapshot); preferred vehicle category; passenger count; target arrival time; suggested pickup time; status `DRAFT → SAVED (awaiting merchant) → QUOTED → ACCEPTED (→ ride created) | DECLINED | EXPIRED | CANCELLED`. **May exist before any ride booking.**
- **OrderRideLink**: order reference; ride-booking reference (§17); purpose `TO_PICKUP | TO_DINE_IN | RETURN`; scheduling and change history.
- Shared backend services: slot availability, stock/seating allocation, restaurant confirmation, ride quotation, departure-time calculation, booking creation, dispatch, rescheduling, cancellation/refunds, notifications. **Atomic transactions, idempotency keys and version checks** prevent duplicate or conflicting reservations and bookings.

#### 16.37.2 Independent states (linked only for coordination and display)
Merchant order (§5.2) · dining reservation · transport preference · ride booking (§17.4) · **driver assignment** (§5.4, separate from ride booking — `SCHEDULED` never implies a driver; UI says "Chauffeur pas encore attribué") · each payment · each refund · each payout. An **order cancellation never automatically marks the ride cancelled or refunded**, and vice versa.

#### 16.37.3 Customer app
- Fulfilment options per eligible order: **Livraison**, **À récupérer** (pickup), **Sur place** (dine-in) — dine-in only where the branch enabled it.
- Date/time selection with slots from the branch's opening hours, preparation time, capacity and booking cutoff; clear confirmation status; reschedule and cancel options.
- **Pickup**: requested collection time; **merchant-confirmed readiness time**; pickup address, landmark, collection instructions and **handover code**; pickup window.
- **Dining**: number of guests; selected time labelled "**Heure d'arrivée demandée au restaurant**"; confirmed meal-service timing shown separately; seating shown as **Demandée** or **Confirmée**; booking and late-arrival conditions displayed.
- **Charges**: food/shopping and transport shown separately, with a combined summary where useful. Pickup and dine-in have **no delivery charge**; transport has its own accepted fare; other configured fees itemised (§16.31).
- **Cash orders remain eligible** under existing cash rules; no digital prepayment required just to use this feature.

**Transport offer** — shown immediately after an eligible pickup/dining order is placed:
> **Besoin d'un trajet jusqu'à [merchant] ?**
- Shows: order/reservation time; pickup address; restaurant/store destination; estimated journey duration; **suggested departure time**; **estimated arrival time**; available car and passenger-motorcycle categories; **ride fare and quote expiry**.
- Actions: **Programmer une voiture · Programmer une moto · Modifier le lieu/l'heure de départ · Non merci**.
- Transport is optional and requires **explicit confirmation of a valid quote**. Declining leaves the order valid.
- **If merchant confirmation is pending**: show the offer immediately, let the customer **save transport preferences**, explain "Trajet en attente de la confirmation du restaurant", and request acceptance of a valid ride quote **after** the merchant confirms, before creating the ride booking. Optional (config, off by default): the customer may pre-authorise automatic booking on confirmation only up to a stated maximum fare and category, shown as booking terms.

#### 16.37.4 Departure-time calculation
- `suggestedPickup = targetArrival − estimatedJourneyDuration − arrivalBuffer` (buffer configurable by country/city/branch), rounded to 5 min; `estimatedArrival = suggestedPickup + estimatedJourneyDuration`.
- Target arrival: **confirmed collection time** for pickup; **confirmed restaurant arrival time** for dining (requested time used for preferences while pending, clearly labelled).
- Example: arrival 19:00, journey 20 min, buffer 10 min → pickup 18:30, estimated arrival 18:50.
- Customer can edit the suggestion. Use the routing provider's **time-aware** estimates where supported (§12.2); label estimates; if routing is unavailable, use the fallback with a clear "estimation approximative" label.
- **Recalculate** when: origin changes, merchant changes the confirmed time, customer reschedules, destination branch changes, or journey estimates change materially. Any change affecting the accepted fare or booking requires customer approval.
- Timestamps stored in UTC, displayed in the location's time zone.

#### 16.37.5 YETARI Partner app and web portal (merchant space) (same functions and permissions in both)
- Enable/disable pickup and dining **per branch**; configure slots, preparation lead times, booking cutoffs, seating capacity, guest limits and booking duration.
- Upcoming pickup and dining list; accept, reject or **propose another time**; confirm seating; update estimated readiness/service timing; mark ready; confirm collection or arrival (code); record late arrivals, missed collections and no-shows.
- **No overbooking**: confirmed stock (§16.15) and seating allocations are reserved atomically per slot.
- Clearly distinct statuses: **Commande acceptée · Table demandée · Table confirmée · Commande prête · Client arrivé · Commande récupérée / Service terminé**.
- Sees only the linked ride's **arrival estimate** — no other customer or financial information about the ride.

#### 16.37.6 Driver app
- Scheduled passenger trips linked to pickup/dining orders show: passenger pickup location and landmark; merchant destination; scheduled pickup time; target arrival time; passenger count; vehicle category; contact and navigation controls (§16.23); trip status and timing changes.
- Existing **Rides / Deliveries / Both** settings apply ("Both" = eligible for either type of work). The pilot's **one active assignment** rule is enforced across all apps and devices of the same person.
- **Scheduled commitments are checked for timing conflicts**: a driver pre-assigned to a scheduled trip cannot accept work that would overlap its window (pickup time − travel to pickup − buffer, through estimated trip end).
- Passenger motorcycle trips go only to a **driver and vehicle approved for passenger transport**; delivery-rider approval never qualifies.
- Scheduled booking status and driver-assignment status tracked separately; offer rejection, timeout, reassignment and manual dispatch supported (§17.8).

#### 16.37.7 Rider app
- Pickup and dining orders create **no delivery-rider assignment**; passenger trips stay in the Driver app.
- If an eligible order changes from pickup to delivery: revalidate availability → calculate the delivery quote → customer approval → update fulfilment and dispatch through the normal workflow.
- Shared availability and assignment checks apply to people holding both Rider and Driver access.

#### 16.37.8 Admin dashboard
- **Linked view**: food/shopping order · dining reservation · transport preference or ride booking · merchant confirmation · scheduled and estimated times · driver assignment · separate payments, refunds and cancellation outcomes.
- **Filters**: upcoming pickups; dining reservations; linked rides; pending merchant confirmations; unassigned scheduled rides; timing conflicts; late preparation; no-shows and failed pickups.
- Authorised staff (§16.25) can coordinate rescheduling, reassign transport, contact customer/merchant/driver, resolve failed bookings, and process permitted refunds/adjustments. Operator actions, reasons and **customer approvals** recorded in the audit history.

#### 16.37.9 Rescheduling and cancellation
Defined handling for: merchant rejection; merchant-proposed time change; customer changes; restaurant closure; unavailable seating; delayed preparation; no available driver; driver cancellation; customer no-show; missed collection; **customer already travelling** (e.g. restaurant change while the ride is in progress → options: continue and wait, change destination with new fare, end ride early per §16.26; never cancelled with a fee automatically).
When one booking changes, the system: identifies linked bookings → calculates alternatives → shows price and cancellation consequences → obtains customer approval where required → notifies affected participants → records the outcome.
- A restaurant rejection offers cancellation or adjustment of the linked transport (free cancellation when caused by the restaurant).
- **Never silently create paid replacement trips or cancel a trip with a fee**; customer confirmation required unless the action was already authorised under clearly accepted booking terms.
- Food and transport cancellation terms are shown separately before each confirmation.

#### 16.37.10 Notifications and localisation
- fr/en strings for every screen, status, error and notification (§12.5).
- Customers: merchant acceptance/rejection; seating confirmation; time-change proposals; upcoming pickup/dining; ride confirmation and driver assignment; driver arrival; delays, cancellations, refunds.
- Merchant staff and drivers receive only relevant changes.
- **In-app notification history**. Notifications are sent through an **outbox** after the booking transaction commits; a notification failure never changes or corrupts booking state (retries with dedupe).

#### 16.37.11 Optional return ride
After check-in or at the estimated end of the meal, "Un trajet retour ?" — separate ride with purpose RETURN, same rules.

### 16.44 Parcel rules: value, insurance, contents
- Sender declares **contents category and value**; optional **insurance** (fee = % of declared value, Pricing center) with a **liability cap** per parcel without insurance (configurable). Terms shown before confirmation.
- **Prohibited and restricted contents** list (weapons, drugs, cash above a limit, hazardous goods, live animals, etc.); sender confirms compliance.
- Rider may **inspect** or refuse a parcel that looks unsafe or mismatched; photo of the parcel at pickup and at delivery; packaging requirements for fragile items.
- Loss/damage claims through cases (§16.2) with declared value and photos; payout limited by insurance/cap.

### 16.48 Age-restricted items at handover
- Products flagged age-restricted (alcohol, tobacco where allowed) require: customer confirms age at checkout; **rider checks ID at delivery** (date of birth ≥ the country's legal age, config) in the app (no photo stored, just "checked"); no handover to minors or to someone else without ID; refusal → return flow with configured fee.
- Same check by staff at pickup. Not available for orders "for someone else" unless the recipient shows ID.
