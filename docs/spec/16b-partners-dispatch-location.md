# Yetari spec — Riders/drivers onboarding, dispatch quality, flags, sign-in, identity, maps, customer location, capacity, customer trust
Part of **§16. Core completeness (built in Phases 1–2)** — these are part of the core product, not optional growth features. Section numbers are global; see the index in CLAUDE.md.

### 16.5 Rider onboarding
- Status: APPLIED → DOCUMENTS_SUBMITTED → TRAINING → APPROVED | REJECTED; later SUSPENDED / DEACTIVATED, always with reason.
- Documents required by the applicable eligibility rules (§16.5.1) — e.g. ID, education certificate, and where required by law: driving licence, vehicle registration, insurance — plus a photo, in private storage (§10.4), with expiry dates and reminders; expired documents automatically block dispatch.
- Training completion and equipment issued (bag, helmet, any deposit) recorded.
- **Only APPROVED riders with valid documents can receive offers.**

#### 16.5.1 Eligibility rules and waivers (riders and drivers)
Eligibility is **configuration, not code**: an `EligibilityRuleSet` per country × city × role (RIDER / DRIVER) × vehicle type/class. Each rule has: `code`, description (fr/en), `source` = PLATFORM or GOVERNMENT, `waivable` (bool), required documents, and for GOVERNMENT rules a legal reference.

**Default PLATFORM rules for Cameroon** (moto riders and moto-taxi drivers; copied to other vehicle types unless changed):
1. `MIN_AGE_21` — at least 21 years old (age computed from the date of birth on the verified ID).
2. `NATIONAL_ID` — valid national ID card (CNI) or passport, photo matched to a selfie.
3. `EDUCATION_OR_AGE` — **either** BEPC or equivalent (certificate uploaded) **or** age ≥ 40 and < 65.
- A driving licence is **not** a platform requirement by default.

**GOVERNMENT rules** (driving licence category, moto-taxi permit, vehicle papers, insurance, inspection, etc.) are entered per country/city/vehicle from what a lawyer confirms. They are `waivable = false` by default; they can only be marked waivable with a written legal reference (e.g. an official exemption), entered by PLATFORM_ADMIN and audited.

**Waivers**
- Who: a new membership `ONBOARDING_MANAGER` can request a waiver; a second person (PLATFORM_ADMIN or another ONBOARDING_MANAGER) must approve (two-person rule). Config option to allow single approval for specific rules.
- What: one or several waivable rules for one applicant, with a required reason, optional conditions (e.g. extra training, probation period with limited zones/hours), and optional expiry date.
- **Bulk waivers**: a rule can be turned off for a whole city/role/vehicle type through a configuration change (audited, §16.11) — e.g. to waive `EDUCATION_OR_AGE` in a market where it blocks recruitment.
- Waived rules are shown on the applicant's file ("Waived by X, approved by Y, reason, expiry"). Expired waivers re-block dispatch like expired documents.
- Every waiver request, approval, rejection and revocation is in the admin audit log.

**Evaluation**
- The onboarding screen shows each rule as PASSED / FAILED / WAIVED / PENDING_DOCUMENT. An applicant is approvable only when every rule is PASSED or WAIVED. Re-evaluated on document expiry, rule changes and birthdays crossing an age limit (e.g. reaching 65 on the no-diploma path → review case, not automatic deactivation without human review).
- Date of birth and education certificates are sensitive documents (§10.4); only onboarding staff can view them.
- **Founder note**: confirm with a lawyer that the age and education criteria are lawful in each country and that the platform's insurance covers riders/drivers without a driving licence where the law allows it.

### 16.6 Phone number privacy
- Riders and merchants see/call a customer's number **only while the order is active** (plus a short grace period, config). Afterwards it is hidden in all their screens and APIs.
- Calls go through a `CallProvider` interface: use number masking if a provider is available in Cameroon; otherwise direct dial, active-order only. Access to phone numbers is logged.

### 16.18 Quality-based dispatch (riders and drivers)
- Step 1 — **eligible and close**: only candidates passing all eligibility filters (§9, §17.8) and within a "comparable distance" of the closest candidate: pickup time ≤ closest + X minutes **or** ≤ closest × (1 + Y%) (config per city).
- Step 2 — **best quality first** among those: rank by a quality score = weighted average rating (more stars), fewest complaints (rate per 100 jobs, recent jobs weigh more), on-time rate, acceptance/completion rate. Weights configurable per city and role.
- New partners with fewer than N jobs get a neutral starting score so they still receive work.
- Fairness option: limit how many consecutive offers the same top partner gets when others are idle (config).
- Flagged partners (§16.19) are excluded or deprioritised according to flag severity.
- Each offer records the candidates considered, their scores and why the winner was chosen (for audits and disputes).

### 16.19 Partner flags and review
A `PartnerFlag` (per role — a dual-role driver can be flagged for rides but not deliveries) with severity:
- `WATCH` — no restriction, appears in review list.
- `RESTRICT` — deprioritised in dispatch, optional zone/hour limits.
- `HOLD` — **no new offers until a person reviews and clears it.**

**Automatic flag rules** (configurable thresholds, each can be turned on/off):
1. **Bad ratings**: average below threshold (e.g. < 3.5) once the partner has ≥ 3 rated jobs, or 3 ratings of 1–2 stars in their last N jobs → WATCH or RESTRICT.
2. **Complaints**: complaints with partner fault above a count or rate in a period → RESTRICT; serious categories (rider/driver behaviour, safety) → HOLD.
3. **"Marked delivered but not delivered"**: customer reports NOT_DELIVERED on an order the partner marked DELIVERED → **HOLD immediately** (always on a partner's first orders; configurable afterwards), until a person investigates (delivery code log, GPS trace, photo).
4. Other reasons: cash not handed in on time or cash discrepancies; ride commission debt overdue; high cancellation after accepting; route deviation or long unexplained stops; GPS spoofing / location jumps; fraud score (§18.10); safety incident or SOS misuse; expired documents or waivers; repeated lateness; customer-reported mismatched person or vehicle. Admin can also flag manually with a reason.
**Review workflow**: each flag opens a case (§16.2) with all evidence; the partner is notified and can give their side in the app; reviewer decides CLEAR, WARNING, RETRAINING, SUSPEND (with end date) or DEACTIVATE — reason required, audited. Partners can see their active flags and what to do.

### 16.20 Sign-in methods
Configurable per country and per app; at least one verified method per account:
- **Phone + one-time code** by SMS (through SMS aggregators, so no direct deal with MTN/Orange is required), with **WhatsApp code** as a fallback where available.
- **Email + one-time code** (or magic link). Email can be the main identifier for users who prefer it (e.g. diaspora).
- **Phone or email + personal PIN** (4–6 digits, set by the user, stored hashed): for when SMS is unreliable. Lockout after N wrong tries, PIN login only on a **trusted device**; a new device needs a code (SMS/WhatsApp/email) or a support identity check. PIN reset via email/SMS code or support check.
- Riders, drivers, merchants and staff: PIN + trusted device allowed, but sensitive actions (payout account change, bank details) always need a second check.
- All §10.2 protections (expiry, single use, cooldowns, limits) apply to every code.

### 16.21 Identity verification (riders, drivers, merchants)
- **Camera capture of ID** (CNI, passport, licence) front and back in the app, with on-screen frame, blur/glare/crop checks, and auto-capture.
- Reading the ID (OCR) to pre-fill name, date of birth, ID number and expiry; the applicant confirms.
- **Selfie with liveness check** (blink/turn head) and **face match** against the ID photo through an `IdentityVerificationProvider` interface (third-party KYC provider chosen by the founder; mock in dev).
- **Manual verification** by ONBOARDING_MANAGER or support: side-by-side view of ID and selfie, optional video call, decision with reason. Manual check is always available as fallback and can be required for final approval (config).
- Result per check: PASSED / FAILED / NEEDS_REVIEW, feeding the eligibility rules (§16.5.1, e.g. age from date of birth).
- Explicit consent before face processing; biometric data kept only as the provider requires and deleted per retention policy; ID numbers encrypted at rest; images in private storage (§10.4).
- Periodic selfie re-check before going online (config) to stop account sharing.

### 16.22 Maps
- `MapsProvider` interface supports Google Maps, Mapbox and OpenStreetMap-based providers, chosen per country (cost and coverage).
- **Admin map tools**: draw and edit polygons for operating zones, pricing neighbourhoods (§16.16), restricted areas (§17.1), night zones, airport/fixed-route areas; import/export GeoJSON; see live riders, drivers, orders and rides; heatmaps.
- **Custom map layer**: platform points of interest (markets, junctions, landmarks, stores) and moderated landmark notes (§18.8) shown to riders/drivers.
- Customer, rider and driver apps show maps for pin selection, tracking and navigation hand-off; partners can cache map areas for weak networks where the provider allows.

### 16.23 Seeing and reaching the customer's location (riders and drivers)
**What the rider/driver sees**
- **Before accepting an offer**: pickup area (neighbourhood name), approximate distance and time to pickup, drop-off neighbourhood and trip distance, price/earnings. Not the exact customer pin, name or phone (privacy).
- **After accepting (active job only)**: an in-app map with
  - the **exact pin** of the pickup point (store, sender or passenger) and of the drop-off point (buyer/recipient), the route from the partner's position, distance and ETA;
  - the **landmark text, address photo and voice note** (§18.6) and landmark notes from other partners (§18.8);
  - if the customer gave **only a zone**: the zone outline highlighted on the map with its centre and the landmark text; on entering the zone the app prompts the partner to call or message the customer;
  - the customer's **live location** if the customer chose to share it (see below).
- **"Navigate" button**: opens turn-by-turn directions in Google Maps, Waze or another installed navigation app with the exact coordinates (or the zone centre), and returns to our app afterwards. In-app route display as fallback.
- Location details are hidden again when the job ends (same rule as phone numbers, §16.6). Access is logged.

**What the customer can do**
- Move the pin or update the landmark before pickup; after pickup, changes need the partner's acknowledgement and may re-price the job (documented change rule, §16.7 / §17.5).
- **Share live location** for the duration of the job ("venez me trouver où je suis") — essential for passengers waiting at the roadside and buyers who move. Sharing stops automatically when the job ends or the customer turns it off.
- See the rider/driver approaching on the map with last-update time (§9).

**Arrival**
- Geofence: when the partner is within X metres (config) of the pin or inside the zone, the app shows "Arrivé" and notifies the customer; DRIVER_ARRIVED for rides requires this (§17.4).
- If the customer can't be found: in-app call, message, wait timer, then the failed-delivery / no-show rules (§5.2, §17.6).

### 16.28 Service eligibility and capacity
A provider receives a job only if **all** apply:
- Holds the right **approved role** (RIDER for deliveries, DRIVER for rides, §17.0), in the right mode, with valid documents, eligibility rules passed or waived (§16.5.1), no HOLD flag (§16.19), within cash/debt limits.
- **Vehicle capacity** fits the job, from config per vehicle type:
  - Deliveries: order **size class** (from products' size class, §16.15) and total weight ≤ vehicle limits (e.g. BICYCLE: SMALL only, ≤ 5 kg; MOTO: up to MEDIUM, ≤ 20 kg; CAR: up to LARGE; VAN: BULKY). Items needing special handling (hot food bag, fragile, gas bottles §18.5, cold chain for some pharmacy items) require the matching equipment/approval flag.
  - Parcels: declared size and weight ≤ vehicle limits.
  - Rides: passenger count ≤ seats of the class (MOTO = 1); luggage option only for classes that allow it.
- The vehicle/service is allowed in both pickup and drop-off areas (§17.1 restricted areas, night zones).
Customers can only choose options that at least one eligible vehicle type in their city can serve; otherwise the quote explains why.

### 16.47 Customer trust, risk and blocking
- **Trust levels** for customers (NEW → REGULAR → TRUSTED) from verified phone, completed orders and history.
- Cash is limited by §7.9 (pickup and eligible rides only). For pickup, new customers have a limit on unpaid "payer sur place" orders; repeated no-shows disable pay-on-site. Ride cash eligibility uses trust level and rating (§7.9).
- **Customer flags** (same model as §16.19: WATCH/RESTRICT/HOLD) for fake orders, repeated refusals, abuse of riders/drivers/merchants, chargeback fraud, promo/referral abuse; review with appeal; blocking audited.
- Failed-delivery costs caused by the customer may be charged on the next order (shown and agreed in terms).

### 16.49 Partner legal status (to be decided with a lawyer)
- The platform supports an **independent-partner model** by default (partners choose when to go online, may refuse offers, are paid per job) but the actual legal model (independent, employee, via a partner company/fleet) must be decided with a Cameroonian labour lawyer, including social security (CNPS) and tax obligations.
- Configurable: engagement type per partner, earnings statements (monthly), any withholding fields required by the accountant, contract versions accepted (§16.13).
