# Yetari spec — Rides

## 17. Rides (ride-hailing, Phase 5)
### 17.0 Riders vs drivers — two separate partner types
| | Delivery rider ("livreur") | Ride driver ("chauffeur") |
|---|---|---|
| Carries | food, groceries, shop products, pharmacy items, parcels | people |
| App | Rider app (or Driver app in Delivery mode for dual-role drivers) | Driver app |
| Role | RIDER | DRIVER |
| Onboarding | §16.5 + eligibility rules §16.5.1 (default: age ≥ 21, ID, BEPC or age 40–64; licence only if the law requires it), vehicle papers, delivery training, delivery bag | §17.3 + eligibility rules §16.5.1 (same platform defaults) + government requirements for carrying passengers (permits, **passenger insurance**, inspection, licence where required), passenger-safety training, background check where legally possible |
| Vehicle types | MOTO, BICYCLE, CAR, VAN (delivery) | MOTO-taxi, TRICYCLE, CAR_ECO/COMFORT/XL (§17.2) |
| Dispatch pool | delivery dispatch (§9) | ride matching (§17.8) |
| Money | cash custody of customer payments + earnings (`RIDER_*` accounts, §8) | keeps cash fares, owes commission (`DRIVER_*` accounts, §17.7) |
| Codes | delivery code at handover | ride PIN at pickup |
| Ratings, scores, incentives, support queues, KPIs | delivery-specific | ride-specific |
| Customer sees | "Votre livreur" | "Votre chauffeur" + plate |
- **Delivery-only riders never get ride offers.** Ride offers go only to people holding an approved DRIVER role.
- **One driver can do both** (`allowDualRole`, **on** by default in Cameroon). A driver who also passes delivery onboarding (delivery training, delivery bag, vehicle allowed for deliveries) holds both roles: DRIVER + RIDER.
  - Dual-role drivers use the **Driver app**, which has a mode switch: **Rides**, **Deliveries** or **Both**. In "Both" they receive ride and delivery offers.
  - **One active job at a time**: never a passenger and a delivery together. They can switch mode only when they have no active job. (Later, a config option may allow small parcels during rides only if the law and the passenger allow it — off by default.)
  - Each role keeps its own approval, documents, ratings, scores and incentives. Losing one role (e.g. delivery suspended) doesn't remove the other.
  - **Money stays separate**: delivery cash custody and earnings (`RIDER_*`) and ride commission and earnings (`DRIVER_*`) are separate accounts, but the app shows one combined earnings summary with a clear split, and payouts/netting between them happen only through explicit, visible journals (§8).
  - Cash limits apply per role: too much delivery cash blocks new cash deliveries; too much ride commission debt blocks new rides.
- Both apps are built from the shared `partner-core` package, but are separate builds with their own names, icons and Play Store listings.

Passenger transport like Yango, built on the same platform: same accounts, payments, ledger, dispatch engine, onboarding, safety, cases, audit and configuration. Feature flags `rides` plus one per vehicle class. Rides run in the same customer app (a "Course/Ride" tab) but drivers use the separate **Driver app** (§17.0).

### 17.1 Regulatory first
Before enabling rides in any city, the founder confirms with a lawyer and the authorities: the transport/ride-hailing licence for the platform, driver licence categories, taxi/moto-taxi permits, vehicle inspection (visite technique), passenger insurance, and **where moto-taxis are prohibited** (e.g. parts of Douala). These become configuration: allowed vehicle classes per city, and **restricted pickup/drop-off areas per vehicle class** (polygons). Quotes inside a restricted area are refused with a clear message.

### 17.2 Vehicle classes (config per city)
e.g. `MOTO` (moto-taxi, 1 passenger, helmet required), `TRICYCLE`, `CAR_ECO`, `CAR_COMFORT`, `CAR_XL`. Each class: seats, allowed areas, fare rules, required documents. Ride vehicle classes are separate from delivery vehicle types (MOTO, BICYCLE, CAR, VAN for riders).

### 17.3 Drivers and vehicles
- Separate `DriverProfile` and driver onboarding pipeline (same document/expiry infrastructure as §16.5 and the same eligibility rules and waiver system as §16.5.1, with the government requirements for carrying passengers added per city/class).
- `Vehicle`: plate, make, model, colour, year, class, photos (front/back/side/interior), and the vehicle documents required by the eligibility rules (registration, insurance, inspection certificate, taxi/moto permit) — each with expiry; expired documents block ride offers automatically.
- Vehicle can be linked to one active driver at a time (fleet owners later).
- Profile photo shown to passengers; photo re-verification (selfie check) can be required periodically by config.

### 17.4 Ride lifecycle (separate state machine, same audit log §5.6 with machine RIDE)
`REQUESTED → (SCHEDULED →) SEARCHING → DRIVER_ASSIGNED → DRIVER_ARRIVING → DRIVER_ARRIVED → IN_PROGRESS → COMPLETED`

**Ride booking status and driver assignment are separate records**: assignment uses the §5.4 machine (UNASSIGNED/OFFERED/ASSIGNED/EXPIRED/RELEASED); a SCHEDULED ride shows "Chauffeur pas encore attribué" until assignment is ASSIGNED. Scheduled rides may be pre-assigned; pre-assigned drivers are protected from overlapping commitments (§16.37.6).

Customer-facing transport labels (fr/en): Demandée / Requested · Programmée / Scheduled · Chauffeur trouvé / Driver assigned · En approche / Arriving · Arrivé / Arrived · En course / In progress · Terminée / Completed.
Exits: `NO_DRIVER_FOUND`, `CANCELLED_BY_PASSENGER`, `CANCELLED_BY_DRIVER`, `CANCELLED_BY_SUPPORT`.
| Transition | Actor | Rules |
|---|---|---|
| REQUESTED → SCHEDULED | system | Scheduled ride: customer approved the fare quote for a future pickup time; matching starts at pickup time − lead time (§16.24). |
| SCHEDULED → SEARCHING | system | Lead time reached. |
| REQUESTED → SEARCHING | system | Valid unexpired fare quote; pickup and drop-off allowed for the class; payment method OK (mobile money pre-authorised/held only if provider supports it, otherwise pay at end). |
| SEARCHING → DRIVER_ASSIGNED | driver | Atomic accept (§9 rules, assignmentVersion). Search timeout → NO_DRIVER_FOUND. |
| DRIVER_ASSIGNED → DRIVER_ARRIVING | system | Passenger sees driver name, photo, rating, vehicle, plate, live position with last-update time. |
| DRIVER_ARRIVING → DRIVER_ARRIVED | driver | Must be within X metres of pickup (config). Starts free waiting time. |
| DRIVER_ARRIVED → IN_PROGRESS | driver | **Ride PIN** given by passenger (server-generated, never returned to driver APIs, §10.3 rules) confirms the right passenger and right car. |
| IN_PROGRESS → COMPLETED | driver | Near destination or passenger confirms; final fare computed server-side. |
| any before IN_PROGRESS → CANCELLED_* | passenger, driver, support | Cancellation fee rules (§17.6); reason required for driver/support. |
- One active job per partner (ride or delivery, never both at once).

### 17.5 Fares
- Pricing mode per city × class: DISTANCE, ZONE_TO_ZONE (neighbourhood to neighbourhood) or HYBRID (§16.16).
- `FareRule` per city × class: base fare, per km, per minute, minimum fare, booking fee, free waiting minutes, waiting fee per minute, cancellation fee, taxes (§16.1). All amountMinor.
- **Upfront price**: quote from route distance/time via `MapsProvider`, valid for N minutes. Final fare = upfront price unless the trip changes materially (added stop, destination change, route > X% longer or waiting beyond free time) — then recalculated with the reason shown on the receipt.
- **Surge / demand pricing**: multiplier per zone and class, only from documented rules (demand vs available drivers) or operations override with audit reason; **capped** per config; always shown before confirmation.
- Optional later: passenger price offer / driver counter-offer (flag `priceOffers`).
- Airport and fixed-price routes (e.g. Douala airport) as configured flat fares.

### 17.6 Cancellations and no-shows
- Passenger cancels free within a grace period after assignment; after that, cancellation fee. Passenger no-show after waiting time → no-show fee to driver.
- Driver cancellation after accept → counted against acceptance/cancellation rate; repeated → review.
- Fees only charged where a payment method allows; cash no-show fees become passenger debt added to the next ride (shown clearly) or waived by support.

### 17.7 Payments and driver accounts
- Payment methods: cash **only for eligible customers (§7.9)**, MTN MoMo, Orange Money, cards, sponsor/diaspora payment (§16.17), later Aurelius Pay and corporate accounts (§18.3).
- **Cash rides**: the driver keeps the fare; the platform's commission becomes `DRIVER_COMMISSION_RECEIVABLE:{driverId}` (the driver owes it). Mobile-money rides: the platform collects, keeps commission, credits `DRIVER_PAYABLE`.
- Driver **balance** = payables − commission owed, shown transparently with every entry. Drivers can top up by mobile money. Ride offers stop when owed commission exceeds a configurable limit.
- Netting of payables against commission owed is an explicit, visible journal (§8). Cash ride fares are **not** rider cash custody (unlike delivery COD) — keep the accounts separate.
- Commission rate per city/class in config; tips 100% to driver (§16.8). Receipts with tax lines (§16.1).

### 17.8 Matching
- Candidates: approved DRIVER role (including dual-role drivers in Rides or Both mode; never delivery-only riders), online, APPROVED, valid documents and vehicle, matching class, fresh location (§9), not on another job.
- Rank with **quality-based dispatch** (§16.18): among drivers with comparable pickup time, the best-rated with fewest complaints first. Flagged drivers follow §16.19. Offer one at a time with timeout, then expand radius; optional broadcast to top-N with atomic first-accept.
- Driver sees pickup area, estimated fare/earnings and trip distance before accepting; exact drop-off rules by config.
- Destination filter for drivers going home (limited uses per day). Later: queue at airport.

### 17.9 Safety
- Ride PIN at pickup (§17.4). Driver/vehicle details and plate check prompt for passenger.
- **Share trip** link with live location for trusted contacts. **SOS** for passenger and driver → operations alert with live location (§18.8). Emergency numbers shown.
- Route deviation and long unexpected stops detection → automatic check-in prompt, then operations alert.
- Optional preference for women passengers to request women drivers where supply allows (flag `womenDriverPreference`).
- Moto: helmet confirmation for passenger; maximum one passenger.
- Night-time rules per zone. Trip GPS trace stored for incidents (retention per §16.13).
- Case categories added: LOST_ITEM, SAFETY_INCIDENT, FARE_DISPUTE, DRIVER_BEHAVIOUR, PASSENGER_BEHAVIOUR (§16.2). Lost item flow connects passenger and driver without revealing numbers (§16.6).

### 17.10 Passenger features
- Saved places (home, work), pickup point suggestions with landmark text (§2), ride for someone else (their name and phone; they receive the PIN by SMS), multiple stops (config max), scheduled rides (dispatch starts before pickup time), ride history and receipts, two-way ratings (§16.4).

### 17.11 Driver app features
- Go online by service (rides/deliveries/both), demand heatmap (§18.10), navigation hand-off, waiting timer, earnings by day/week, balance and top-up, document expiry reminders, incentive progress (§18.8).

### 17.12 Admin for rides
- Live map of drivers and rides with stale-location display; ride monitoring and intervention; fare rules, surge caps and restricted areas per city/class; driver and vehicle approval; incident queue with priority for SAFETY_INCIDENT; KPIs: ride requests, completion rate, NO_DRIVER_FOUND rate, average pickup time, cancellations by side, driver hours online vs utilised, commission owed outstanding.

### 17.13 Ride acceptance tests
- Two drivers cannot accept the same ride; expired offers cannot be accepted.
- Ride cannot start without the correct PIN; driver APIs never return the PIN.
- Quotes in restricted areas for a class are refused.
- Final fare equals upfront price unless a documented change rule applies; surge never exceeds the cap and is shown before confirmation.
- Cash ride creates commission owed, not cash custody; offers stop above the commission debt limit; top-up reduces the debt.
- Cancellation and no-show fees follow the grace rules.
- Expired vehicle or driver documents block offers.
- SOS and route-deviation alerts reach operations with location.
- Delivery-only riders never receive ride offers; ride-only drivers never receive delivery offers.
- A dual-role driver in "Both" mode receives both offer types but can never hold a ride and a delivery at the same time; mode switch is refused during an active job.
- Suspending one role of a dual-role driver leaves the other working; their delivery and ride accounts stay separate.
- Rider and driver money never mix: delivery cash custody and ride commission debt are in separate accounts and screens.
