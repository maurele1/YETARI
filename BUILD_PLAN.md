# Build Plan — prompts for Claude Code

Put CLAUDE.md at the root of the project and the `docs/spec/` folder next to it (CLAUDE.md is the core; detailed sections are in docs/spec/, see its index). Each step lists the spec files to read first. Paste one prompt at a time, review, test, then continue. Every step ends with Claude Code updating the phase report (CLAUDE.md §19).

---

## ⭐ Pilot path (do this first)
For the Douala pilot (CLAUDE.md §1A), follow **Phase 1 and Phase 2 only**, in order, with these simplifications:
- 1.2: Rules and Pricing centers in **minimal** form (edit by city/zone, versions, audit, rollback); simulator and two-approver later.
- 1.9: onboarding with **manual** ID check; automated face match when a provider is contracted.
- **2.1 (MoMo/Orange Money) is mandatory before launch**: deliveries are paid online (§7.9); cash only for pickup.
- 2.1b: skip cards/bank/diaspora for the pilot.
- 2.7: scheduling and pickup only if time allows (ASAP-only is acceptable for the pilot).
- Mandatory before launch: 2.6, 2.6a, 2.6b (essential parts), **2.9** (security, load, hosting, fallbacks), the web-ordering part of **2.10**, and **2.12** (launch rehearsal). 2.11 (pay by a relative, local) is optional for the pilot.
Phases 3–10 start after the pilot is live and stable.

---

## PHASE 1 — Foundation and complete cash-delivery journey

### 1.1 Monorepo and runtime
> Read CLAUDE.md fully, especially §2B (visual identity), §2A (platform invariants, including rules 14, 15 and 16 — every module switchable independently — all prices from the Pricing center and all business rules from the Rules center) and §4A (money checklist) — every step must respect them. Set up the monorepo (§11, §13): pnpm + Turborepo, the five apps and shared packages, Docker Compose with PostgreSQL 16 + PostGIS and Redis. Use Node 24 LTS; check whether all pinned dependencies support Node 26 LTS and report before deciding. Pin exact versions, commit the lockfile, write docs/runtime.md and a placeholder-only .env.example. Make `pnpm dev` start everything and add a /health endpoint. Create the YETARI design system in packages/ui per §2B (tokens for colours, typography with bundled Inter, spacing, radius, shadows; buttons, cards, status badges with icon+text, navigation; Tailwind config for the web) and a CI contrast check. Set up CI per §16.12 (lint, typecheck, unit tests, PostGIS integration tests) and the dev/staging/production environment structure with separate .env files. Report the commands you actually ran and their results.
> 📄 *Read first:* CLAUDE.md + `docs/spec/01-design-settings.md`, `docs/spec/16d-platform-admin-ops.md`

### 1.2 Country, city, zone configuration + money package
> Build the **Rules center** foundation (§16.39): rule registry with types, defaults, min/max, scopes, permissions and fr/en descriptions; scoped resolution (most specific wins) with time rules; versions, effective dates, approvals, rollback, audit; admin screens generated from the registry; a CI check that fails on unregistered business constants; and the locked protections that have no admin control. Every later step registers its rules here instead of hard-coding them. Include the **module switches** (§16.52): module registry with dependencies, master switches per platform/country/city/zone, dependency checks, drain mode, app maintenance mode, server-driven switches read by all apps, and the switch-matrix test harness in CI. Every new module added later must register itself and pass the switch matrix. Then implement Country/City/Zone (§3) with the Cameroon seed, feature flags, an enabled flag, and the tax configuration from §16.1 (Cameroon VAT seeded as a placeholder marked "to be confirmed by accountant"). Implement packages/money (§4): amountMinor + currency, roundHalfUp, basis-point percentages, currency-equality assertions, cashRoundingStep support, with unit tests. Implement Prisma + PostGIS exactly as §11.1, including hand-written SQL migrations, GIST indexes and a GeoRepository with zone-membership tests against real PostGIS.
> 📄 *Read first:* CLAUDE.md + `docs/spec/02-config-orders.md`, `docs/spec/16a-commerce-orders.md`, `docs/spec/16d-platform-admin-ops.md`

### 1.3 Authentication and permissions
> Implement User + Membership (§10.1), phone+OTP login with all §10.2 protections (mock SMS provider behind an interface), and server-side authorization guards for REST and WebSocket. Add tests proving each role cannot access unauthorised records. Set up i18n (fr default, en) in all five products, including error messages, with language choice at sign-up/first launch, change anytime in settings with immediate effect, server-side preferredLanguage used by notifications/SMS/e-mails/receipts, and the mechanism to add languages (pt, es prepared) by files + admin enablement with the 100 % completeness CI check (§12.8). Add sign-in by email code and by PIN on trusted devices, plus WhatsApp code fallback (§16.20). Add versioned Terms/Privacy acceptance at sign-up (§16.13) and the AdminAuditLog (§16.11) used by every privileged action from now on. Build team access management (§16.25): permission catalogue per module/action, ready-made positions, custom roles, platform/country/city scopes, money limits, separation of duties, invite flow with mandatory two-step verification for staff, end dates, instant suspend/remove with session revocation, last-Owner protection and the monthly access review. Tests from §16.40.
> 📄 *Read first:* CLAUDE.md + `docs/spec/04-dispatch-security.md`, `docs/spec/05-field-conditions.md`, `docs/spec/16b-partners-dispatch-location.md`, `docs/spec/16d-platform-admin-ops.md`, `docs/spec/16z-tests-launch.md`

### 1.4 Basic catalogue, addresses, quotes, idempotent orders
> Implement merchants with store status, opening hours and holidays (§16.3), products with modifier groups and modifiers (fr/en names, prices as amountMinor), addresses with contact phone, separate pickup/destination details and manual pin placement when GPS is denied (§12.1), out-of-zone rejection, road routing via MapsProvider with coverage check and flagged fallback (§12.2), and the backend quote/pricing service with expiring quotes and immutable snapshots (§16.7), fee rules with pricing modes DISTANCE / ZONE_TO_ZONE / HYBRID and the neighbourhood price matrix with versioning and CSV import (§16.16), small-order fee, surcharges with caps, tips and tax lines (§16.1, §16.8). All of these are read from the **Pricing center** (§16.38): build the price-rule engine (scopes, time rules, effective dates, versions, guards, approvals, rollback, simulator, CSV import/export) and the admin Pricing section now, including rider pay per delivery and merchant commissions. Every later phase adds its own prices to this same center — never hard-code a price. Build the admin map tools for drawing zones and neighbourhoods (§16.22). Then order creation from a valid quote with Idempotency-Key handling (§6), parcel declared value/insurance/prohibited contents (§16.44), age-restricted item checks at handover (§16.48), OpenAPI contracts with generated client (§16.51), full address and item snapshots, one store per order (§16.30), feature switches by country/city/zone with partner and merchant readiness gates and kill switch (§16.29). Implement the three state machines and audit log (§5) in one module with transition tests, including parcel orders skipping merchant states. Document them in docs/state-machines.md.
> 📄 *Read first:* CLAUDE.md + `docs/spec/02-config-orders.md`, `docs/spec/05-field-conditions.md`, `docs/spec/16a-commerce-orders.md`, `docs/spec/16b-partners-dispatch-location.md`, `docs/spec/16d-platform-admin-ops.md`

### 1.5 Stores and catalogue for all merchant types
> Read CLAUDE.md §16.15. Implement Merchant → Store structure, merchant types and store categories, store page (logo, cover, description fr/en, hours, minimum order, zones served, return policy), merchant staff permissions per store, products with up to 8 photos (upload, validation, compression, resizing, moderation for new stores), variants (size/colour/capacity with SKU, barcode, price, photo, stock), sale prices with dates and price history, stock per variant per store with the append-only StockMovement log, atomic reservation on order placement (no overselling), release on cancel, low-stock alerts, prohibited/restricted items with admin approval, product reporting, and the missing-item ChangeRequest flow with substitutes. Build the merchant web portal (inside the admin Next.js app, scoped by membership) with CSV/Excel import-export with preview, bulk price and stock updates; and in the merchant mobile app a quick stock/price list and barcode scanning. Add all §16.40 stock and catalogue tests, including a concurrency test for the last unit.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`, `docs/spec/16z-tests-launch.md`

### 1.6 Minimal working interfaces for the delivery products
> Build the Paramètres / Settings section of each product per §2C (common items for all users plus each role's specific items available at this stage; later phases add their items). Build minimal but functioning screens using only the §2B design system (navy header home with category cards, one gold primary action per screen, labelled navigation, statuses with icon+text): customer (browse by store category, store page, product page with photo gallery and variant picker, filters, cart, quote, place cash order, track, parcel request, see delivery code), merchant (receive with sound alert, accept/reject, prep time, ready, mark item missing and propose substitute), rider (availability, offers, pickup, handover with code entry, cash collected), admin (live orders, riders with last-GPS-update time, manual dispatch with reason, merchants, zones/pricing). Add search, favourites and reorder (§16.9), store pause/busy controls for merchants, and optional proof-of-delivery photo for riders. Implement §12: drafts and session recovery, paginated catalogues and lists, lazy maps, image compression, resync-after-reconnect with entity versions, and complete fr/en translation coverage including API error codes, notifications, SMS and receipts, with a CI check for missing keys.
> 📄 *Read first:* CLAUDE.md + `docs/spec/01-design-settings.md`, `docs/spec/05-field-conditions.md`, `docs/spec/16a-commerce-orders.md`

### 1.7 Dispatch and handover
> Implement dispatch per §9: eligibility filters, DispatchOffer records, atomic accept with assignmentVersion, one active delivery per rider via partial unique index, offer expiry with BullMQ, radius expansion, manual fallback, invalidation on reassignment, stale-location handling. Only APPROVED riders with valid documents are eligible (§16.5). Rank by quality-based dispatch (§16.18) and record the scoring for each offer. Implement the partner navigation screen (§16.23): approximate area before accepting, exact pin or highlighted zone with landmark/photo/voice note after accepting, route and ETA, Navigate button to Google Maps/Waze, customer live-location sharing, arrival geofence, and hiding location after the job. Implement delivery codes per §10.3 and phone-number privacy (§16.6: numbers visible only during active orders, CallProvider interface, access logged). Add a concurrency test proving two riders cannot get the same order, and tests for wrong/expired/reused codes.
> 📄 *Read first:* CLAUDE.md + `docs/spec/04-dispatch-security.md`, `docs/spec/16b-partners-dispatch-location.md`

### 1.7b Cancellations, exceptions and capacity
> Implement §16.26 cancellation policies by stage and actor (fees, refunds via separate Refund records §7.5, compensations, stock release, ledger entries), the §16.27 exception catalogue with owners, timers, automatic actions, customer messages and escalations, and §16.28 eligibility and vehicle capacity rules in dispatch and quotes. Add the related §16.40 tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/03-payments-ledger.md`, `docs/spec/16a-commerce-orders.md`, `docs/spec/16b-partners-dispatch-location.md`, `docs/spec/16z-tests-launch.md`

### 1.8 Cash accounting (per the cash policy §7.9)
> Implement the cash policy §7.9 (cash only for pickup/on-site and eligible rides; deliveries prepaid online or pay-at-door online for eligible customers) and the append-only ledger. Implement rider cash tracking per §8.1–8.2 but keep it **inactive** by default (only used if cash on delivery is re-enabled for a city): CashExpectation, collection entries at handover, remittance recording with finance verification, signed adjustments, rider cash limit blocking new cash jobs, merchant/rider payables and platform commission entries. Admin finance screens for rider balances and remittances. Implement the payment summary screen before confirmation (§16.31) for cash orders, and cash change handling (§16.45: stated note, rider change float, missing change returned by mobile money or refundable credit). Tests: custody vs earnings separation, reversal-only corrections, unique sourceEventId.
> 📄 *Read first:* CLAUDE.md + `docs/spec/03-payments-ledger.md`, `docs/spec/16c-payments-money-channels.md`

### 1.9 Rider onboarding
> Implement §16.5 and §16.5.1: configurable eligibility rule sets per country/city/role/vehicle (Cameroon defaults: age ≥ 21, national ID with selfie match, BEPC or age 40–64; no driving licence unless a GOVERNMENT rule requires it), PLATFORM vs GOVERNMENT rules, the waiver system with ONBOARDING_MANAGER role, two-person approval, reasons, conditions, expiry and bulk city-level waivers, rule-by-rule status on each applicant file, re-evaluation on changes; identity verification (§16.21): ID camera capture with quality checks, OCR pre-fill, selfie liveness and face match behind IdentityVerificationProvider (mock until a provider is chosen), manual review screen, consent and encrypted ID numbers; rider application, document upload to private storage with expiry dates and reminders, training and equipment records, approval/rejection/suspension with reasons in admin, and automatic dispatch blocking for unapproved riders or expired documents. Add tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16b-partners-dispatch-location.md`

### 1.10 Receipts, ratings and cases
> Implement customer receipts (in app, shareable link, PDF, fr/en) and TAX_PAYABLE ledger entries (§16.1). Implement ratings (§16.4). Implement the unified Case model (§16.2): customer complaints with photos inside the complaint window, support workflow with SLA, resolutions (refund, CUSTOMER_CREDIT, redelivery), fault attribution with FINANCE-approved charges, and payout holds for open disputes. Add tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`

### 1.11 Partner flags
> Implement §16.19 and customer trust/flags §16.47 (trust levels, new-customer cash limits, cash disabled after repeated fake orders, customer WATCH/RESTRICT/HOLD with appeal): PartnerFlag per role with WATCH / RESTRICT / HOLD, all automatic rules with configurable thresholds (bad ratings after 3 rated jobs, complaints, "marked delivered but not delivered" → immediate HOLD, cash, cancellations, GPS anomalies, etc.), manual flags, the review case workflow with partner response, and dispatch exclusion/deprioritisation. Tests from §16.40.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16b-partners-dispatch-location.md`, `docs/spec/16z-tests-launch.md`

### 1.12 Reports
> Build the KPI dashboard in §16.10 with filters and CSV export, including orders per rider per hour, p90 delivery time and estimated contribution margin per order.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16d-platform-admin-ops.md`

**Phase 1 done when:** a boutique can create its store, add products with photos, variants, stock and prices from the phone and by CSV; a **pickup order paid in cash at the store** and a **delivery order paid through the mock payment provider** (real MoMo comes in 2.1) both complete end to end — delivery with options and a tip goes customer → merchant → rider → delivered with a valid code; the customer gets a receipt with tax lines and can rate and complain; merchant commission from cash pickups appears as receivable; every order transition and admin action is audited; the KPI dashboard shows the orders; and all relevant §14 and §16.40 tests pass. Phase report written.

---

## PHASE 2 — Mobile money and delivery operations

### 2.1 Aggregator integration
> Implement the PaymentProvider interface and capabilities (§7.1, §7.6) and one aggregator in sandbox: [Campay / Notch Pay / CinetPay]. Implement PaymentAttempt, WebhookEvent with the documented fallback identity, and the full callback pipeline in §7.3 including server-side authoritative status checks. Handle late/conflicting results with RECONCILIATION cases (§7.4, §16.2). Document the adapter in docs/payments/<provider>.md. Implement payment-method changes after ordering (§7.8) with rider/driver amount updates and pending-payment blocking. Also add a **mock Aurelius Pay provider** with provider contract tests (collection, verification, refund, payout, statement import) run in CI for every provider (§7.7). Tests: wrong amount/currency/reference, repeated callbacks, old failure after success, late success after cancellation.
> 📄 *Read first:* CLAUDE.md + `docs/spec/03-payments-ledger.md`, `docs/spec/16a-commerce-orders.md`

### 2.1b Cards, bank and diaspora payments
> Implement §16.17: Visa/Mastercard through a card-capable provider (hosted page or SDK, 3-D Secure, tokens only), bank transfer with unique references and reconciliation, international payment partner slots, sponsor links for diaspora users with monthly limits, payment-method availability per country/service, chargebacks as DISPUTE cases. Tests from §16.40.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16c-payments-money-channels.md`, `docs/spec/16z-tests-launch.md`

### 2.2 Refunds, settlement, payouts
> Implement refunds (§7.5), the payment summary for mobile money and cards (§16.31), daily reconciliation with provider/bank statement import, matching, mismatch cases, daily report and day close (§16.33), Settlement tracking, payout eligibility (§8.3) and the payout lifecycle (§8.4) with idempotency keys. Unsupported provider operations create MANUAL_FINANCE cases (§16.2). Tests: unreconciled cash blocks payout; a payable can't be paid twice; collection callback alone doesn't make funds available.
> 📄 *Read first:* CLAUDE.md + `docs/spec/03-payments-ledger.md`, `docs/spec/16a-commerce-orders.md`, `docs/spec/16c-payments-money-channels.md`

### 2.3 Rider location, notifications, dispatch recovery
> Implement rider location streaming per §12.3 (Android foreground service, permission flow, battery-optimisation guidance by phone brand, adaptive rate, batched offline points, stale detection) and run the documented test matrix (screen locked, Battery Saver, background, swiped away, low-end phones), push notifications with SMS fallback for critical events, and recovery for: rider app crash mid-job, offer timeouts, rider going offline while assigned, admin reassignment.
> 📄 *Read first:* CLAUDE.md + `docs/spec/05-field-conditions.md`

### 2.4 Android builds and weak-network testing
> Produce EAS Android builds for the three apps. Run a performance pass on a low-end Android profile and throttled 3G: bundle size, image compression, offline drafts, retries with original idempotency keys, never showing offline payment success. Report measured results.

### 2.5 Merchant invoices and privacy rights
> Implement monthly merchant commission invoices with sequential immutable numbering per country and credit notes for corrections (§16.1). Implement account deletion with anonymisation that keeps financial records, data export on request, and configurable retention periods (§16.13). Add tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`, `docs/spec/16d-platform-admin-ops.md`

### 2.6 Production readiness
> Implement §16.12 fully: staging and production deployments, migrations through the pipeline with rollback plan, daily backups with point-in-time recovery and a documented restore test, monitoring and alerts (errors, uptime, queue backlog, webhook failures, unassigned orders, merchant non-response) reaching the operations phone, log redaction, minimum-app-version forced/optional update screens, API versioning, per-city feature flag rollout and rate limiting. Run an end-to-end smoke test on staging and report the results.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16d-platform-admin-ops.md`

### 2.6a Event tracking and analytics store
> Add the event-tracking pipeline and a read-only analytics store (app events, funnels, order/ride/payment/dispatch events, logs and crash data) with pseudonymisation of personal data, so reports now and AI Insights later (§18.10.1) have clean data from day one.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

### 2.6b Operations
> Implement §16.35: merchant lifecycle (verification, training, live, suspension, reactivation, offboarding), partner reactivation and versioned mandatory training, vehicle change re-approval, payout account change protection (step-up, notification, cooling-off, finance review), safety on-call roster with SOS escalation and incident playbooks, support hours/channels and escalation matrix with SLAs and saved replies, cost monitoring budgets and alerts, staged Play Store rollout setup, Data safety/privacy disclosures checklist, in-app and web account deletion, and the full profit module (§16.36): Costs module in admin (manual entry, CSV import, recurring costs, invoices), automatic actual costs from ledger and provider usage, estimated cost rules, allocation rules, the five profit layers (net revenue → contribution → operating profit → net profit), unit economics per order/ride, break-even, cash runway, budgets with alerts, and accountant export. Create docs/assets-register.md listing every critical account. Add tests from §16.40.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16c-payments-money-channels.md`, `docs/spec/16d-platform-admin-ops.md`, `docs/spec/16z-tests-launch.md`

### 2.7 Scheduling and self-pickup
> Implement §16.24: scheduling for every service with time slots from opening hours, prep time and slot capacity, min/max advance and cutoffs, early release to merchants and timed dispatch, reminders; self-pickup with pickup code, hold time, no-show handling and stock release, merchant cash at pickup with MERCHANT_COMMISSION_RECEIVABLE; and the admin ServiceFeeRule screen (self-pickup fee, scheduling fee, scheduled-ride premium, no-show fee, hold times) with scopes, discounts, versions and audit. Add the COLLECTED state to the state machine with tests from §16.40. Dine-in and scheduled pickup are implemented in step 5.7 together with linked transport (§16.37).
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`, `docs/spec/16z-tests-launch.md`

### 2.9 Security, load, hosting and outages
> Verify module isolation (§16.52): per-module queues/workers, timeouts and circuit breakers, health per module, optional automatic degraded mode; run the full switch matrix. Implement §16.41 (threat model, CI dependency/secret/static scanning, partner device integrity checks, WAF and rate limits, incident and data-breach response plan with a rehearsal, security contact), §16.42 (performance budgets and k6 load tests at 10× expected peak), §16.43 (region choice documented with latency measurements, CDN, second-region backups) and §16.46 (provider health checks, automatic fallbacks, status banners). Arrange the external penetration test and fix findings before launch.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16d-platform-admin-ops.md`

### 2.10 Web ordering and iOS customer app
> Implement light web ordering for customers (browse, order, track, pay) for the pilot, then the iOS build of the customer app with App Store requirements (§16.50) — required before diaspora ordering (6.2).
> 📄 *Read first:* CLAUDE.md + `docs/spec/16d-platform-admin-ops.md`

### 2.11 Pay by a relative (local first)
> Implement §16.53 with MTN MoMo and Orange Money for local relatives: Invoice and InvoiceVersion for every payable, the « Faire payer par un proche » option and share sheet, the light fr/en web payment page, separated parties, secure expiring/revocable links (noindex, token redaction, previews never consume), server-verified payments with full-balance V1 and concurrency handling, holds that never extend, version changes, cash/link mutual blocking with up-to-date rider/driver amounts and stale-status warning, refunds to the effective payer, admin tools. International cards and currency display come with diaspora (6.2). Add the §16.40 tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16c-payments-money-channels.md`, `docs/spec/16z-tests-launch.md`

### 2.12 Launch rehearsal (always last before launch)
> Run all §14A launch scenarios end-to-end on separate real Android phones and the admin dashboard on staging with weak-network simulation; automate them in the E2E suite; save evidence in docs/launch-evidence/; rehearse a backup restore and an API rollback. Report pass/fail for each scenario honestly — do not mark anything passed that wasn't run.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16z-tests-launch.md`

(Before 2.1: open a sandbox account with the chosen aggregator and put keys in .env — never in git.)

---

## PHASE 3 — Pharmacy workflow
> Implement the pharmacy launch readiness checklist (§12.6), approved partner pharmacies, PHARMACIST membership, prescription upload with private storage and signed short-lived URLs (§10.4), pharmacist approval/rejection with reasons, availability confirmation, and ChangeRequest with mandatory customer confirmation (§5.5), including extra payment or partial refund for mobile-money orders. Dispatch must stay blocked until all checks pass. Add tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/02-config-orders.md`, `docs/spec/04-dispatch-security.md`, `docs/spec/05-field-conditions.md`

---

## PHASE 4 — WhatsApp ordering
> Read §16.34. Integrate the official WhatsApp Business Platform: business number and webhook configuration, inbound-message deduplication, guided ordering in fr/en with explicit customer confirmation of items, address and total, order creation through the existing backend service, status updates, and escalation to human support. Follow current opt-in, template and 24-hour messaging-window rules, and document them.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16c-payments-money-channels.md`

---

## PHASE 5 — Rides (like Yango)
Start when the delivery core (Phases 1–2) is stable. Before enabling rides for real passengers, the legal checks in CLAUDE.md §17.1 must be done.

### 5.1 Drivers, vehicles and ride configuration
> Read CLAUDE.md §17 fully, especially §17.0 and the launch readiness checklist §12.6 (rides cannot be switched on until it is signed off) (riders and drivers are separate). Create the separate Driver app (apps/driver) by extracting shared code from the rider app into packages/partner-core, the DRIVER role, DriverProfile with its own onboarding pipeline and requirements, the Vehicle model with photos and expiring documents, vehicle classes per city, driver eligibility rule sets reusing §16.5.1 with the government passenger-transport requirements per city/class, restricted pickup/drop-off areas per class (PostGIS polygons), FareRule per city × class, commission rates, and the ride feature flags. Admin screens for driver and vehicle approval. Tests: expired documents block offers; restricted areas refuse quotes.
> 📄 *Read first:* CLAUDE.md + `docs/spec/05-field-conditions.md`, `docs/spec/16b-partners-dispatch-location.md`, `docs/spec/17-rides.md`

### 5.2 Fares and the ride state machine
> Implement upfront fare quotes with pricing modes DISTANCE / ZONE_TO_ZONE / HYBRID (§16.16) using MapsProvider route distance/time, minimum fare, booking fee, waiting time, airport/fixed routes, capped surge with audit, and the ride state machine (§17.4) with the RIDE audit log, the server-generated ride PIN (never exposed to driver APIs), cancellation and no-show rules (§17.6), and final-fare recalculation only for documented changes. Tests from §17.13.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`, `docs/spec/17-rides.md`

### 5.3 Matching
> Implement ride matching (§17.8) reusing the dispatch engine: eligibility filters, pickup-time ranking, one-at-a-time offers with timeout and radius expansion, optional top-N broadcast with atomic first-accept, approved DRIVER role only (never delivery-only riders), one active job per partner across rides and deliveries, destination filter. Implement dual-role drivers (§17.0): DRIVER + RIDER roles, mode switch Rides / Deliveries / Both in the Driver app, delivery offers reaching dual-role drivers through the delivery dispatch, mode switch refused during an active job, separate accounts with a combined earnings summary, per-role cash limits and suspensions. Tests: two drivers cannot get the same ride; delivery-only riders never get ride offers; a driver in Both mode never holds two jobs; suspending one role leaves the other.
> 📄 *Read first:* CLAUDE.md + `docs/spec/17-rides.md`

### 5.4 Ride payments and driver balance
> Implement ride payments (§17.7): cash rides creating DRIVER_COMMISSION_RECEIVABLE, mobile-money rides with commission and DRIVER_PAYABLE, transparent driver balance, mobile-money top-up, offer blocking above the commission debt limit, visible netting journals, passenger debt from cash no-show fees, tips and ride receipts with tax lines.
> 📄 *Read first:* CLAUDE.md + `docs/spec/17-rides.md`

### 5.5 Safety
> Implement §17.9: ride PIN check, driver/vehicle/plate display, share-trip live link, SOS for passenger and driver (build the SOS from §18.8 now), route-deviation and long-stop detection with check-in prompts and operations alerts, helmet confirmation for moto, night rules, GPS trace retention, new case categories including lost items without revealing phone numbers.
> 📄 *Read first:* CLAUDE.md + `docs/spec/17-rides.md`, `docs/spec/18-growth-ai.md`

### 5.6 Apps and admin
> Customer app: Ride tab with saved places, pickup with landmark text, class selection with upfront prices and surge shown, ride for someone else, multiple stops, scheduled rides, live tracking, rating, receipts. Driver app: go online with mode switch (Rides / Deliveries / Both for dual-role drivers), ride and delivery offers, navigation, waiting timer, navigation to the passenger's pin or live location (§16.23), PIN entry, earnings, balance and top-up, document reminders. Admin: live ride map, intervention, fare/surge/restricted-area configuration, incident queue, ride KPIs (§17.12).
> 📄 *Read first:* CLAUDE.md + `docs/spec/16b-partners-dispatch-location.md`, `docs/spec/17-rides.md`

### 5.7 Scheduled pickup, scheduled dining and linked transport (§16.37) — in reviewable stages
Implement in these stages, each with migrations, API contracts, interfaces, event handling, fr/en strings and tests, and a short report (implemented / simulated integrations / checks actually run):
> **5.7a Model and services.** Read §16.37 fully. Add fulfilmentMethod DELIVERY | PICKUP | DINE_IN (separate from service type), Order extensions (requested/confirmed/readiness times, branch, scheduling-policy snapshot), DiningReservation, LinkedTransportPreference, OrderRideLink; shared services for slot availability, atomic stock/seating allocation, restaurant confirmation, departure-time calculation, rescheduling and the notification outbox; idempotency and version checks.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`

> **5.7b YETARI Partner app and web portal (merchant space).** Branch settings (pickup/dining enable, slots, lead times, cutoffs, capacity, guest limits, booking duration), upcoming list, accept/reject/propose time, seating confirmation, readiness updates, ready/arrived/collected/no-show actions, distinct statuses, linked-ride arrival estimate only.

> **5.7c Customer app.** Fulfilment options, slot picker, pickup and dining screens with requested vs confirmed times, handover/check-in codes, conditions, separate charges; the "Besoin d'un trajet ?" offer with all required fields, saved preferences while the merchant is pending, quote acceptance before booking, edit origin/time/category, cash eligibility.

> **5.7d Driver and rider apps.** Scheduled linked trips in the Driver app with all required details, scheduled-commitment conflict checks, one active assignment across apps/devices, passenger-approved drivers/vehicles only, booking vs assignment status, rejection/timeout/reassignment/manual dispatch; Rider app: no assignment for pickup/dining, pickup→delivery change flow with quote and approval.

> **5.7e Admin, rescheduling and cancellation.** Linked view, filters, staff actions with audit of reasons and customer approvals; all §16.37.9 change and cancellation scenarios including "customer already travelling"; return-ride suggestion.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`

> **5.7f Acceptance.** Run every §16.37 test listed in §16.40 on separate real devices in French and English; report results honestly.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16a-commerce-orders.md`, `docs/spec/16z-tests-launch.md`

**Phase 5 done when:** in staging, a customer orders dinner sur place at 19:00 and books the suggested ride, a passenger books a moto and a car ride, a driver accepts, the PIN starts the ride, the fare matches the upfront price, a cash ride creates commission owed, an SOS reaches operations, and all §17.13 tests pass. Phase report written.

---

## PHASE 6 — Top growth priorities
Start only when Phases 1–4 pass their acceptance tests in the Douala pilot.

### 6.1 Seller deliveries with payment on delivery (online)
> Read CLAUDE.md §18.1. Implement SELLER merchants with ID verification, single and bulk (CSV) parcel creation with item value to collect, SELLER_PAYABLE ledger accounts, return-to-seller flow, shareable tracking links, seller dashboard, and seller payouts under §8.3. Feature flag `sellerCod`. Add the §18.14 seller tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/03-payments-ledger.md`, `docs/spec/18-growth-ai.md`

### 6.2 Order for family from abroad
> Implement §18.2 and the international part of §16.53 (international cards and partners, capability matrix by payer country, tested acceptance from target countries, currency conversion display): separate payer and recipient, international payer phone validation, online payment only (cards only if the provider declares the capability), recipient notification with delivery code, gift message, payer status updates and proof of delivery. Feature flag `diasporaOrdering`. Add tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16c-payments-money-channels.md`, `docs/spec/18-growth-ai.md`

### 6.3 Office lunches
> Implement §18.3: scheduled orders, group orders with shared cart link and cutoff, and corporate accounts with Organization, ORG_ADMIN/ORG_MEMBER memberships, spending policies, credit limit, CORPORATE_RECEIVABLE ledger and monthly invoices. Feature flags `scheduledOrders`, `groupOrders`, `corporateAccounts`. Add tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

---

## PHASE 7 — More services and loyalty
### 7.1 Errands
> Implement §18.4 errands: list (text/photo/voice), budget cap prepaid, receipt photo, customer approval, extra payment or refund, RIDER_PURCHASE_FLOAT ledger, prohibited items list. Flag `errands`.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

### 7.2 Gas bottles
> Implement §18.5 with its launch readiness checklist (§12.6): GAS_DEPOT merchants, exchange vs deposit pricing with refundable Deposit records and CUSTOMER_DEPOSITS ledger (§16.32), gas-approved riders only, rider safety checklist. Flag `gasDelivery`.
> 📄 *Read first:* CLAUDE.md + `docs/spec/05-field-conditions.md`, `docs/spec/16c-payments-money-channels.md`, `docs/spec/18-growth-ai.md`

### 7.3 Voice notes and local tone
> Implement §18.6: private voice notes on addresses/orders (60s max, compressed, rider + support access only) and an optional informal tone variant of fr/en strings. Flag `voiceNotes`.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

### 7.4 Referrals, subscription, promotions
> Implement §18.7: referral codes with first-delivered-order reward and anti-fraud, a monthly delivery Pass with mobile-money renewal reminders, promo codes with fundingSource and PROMO_EXPENSE ledger, merchant featured placement. Flags `referrals`, `subscriptions`, `promotions`. Add §18.14 tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

---

## PHASE 8 — Riders and merchants
> Implement §18.8 and §18.9: order batching (flag `batching`, only if every order's ETA promise holds), rider instant payout of eligible earnings with visible netting journal, rider score and configurable incentive rules with ledger bonuses, SOS button and night-zone rules, moderated shared landmark notes tied to locations, merchant sales dashboard, and an opt-in financing-partner referral (no lending by us). Flags `riderInstantPayout`, `riderIncentives`, `riderSafety`, `landmarkNotes`.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

---

## PHASE 9 — AI
> Implement §18.10: rules-based ETA with data collection for later model training; AI support agent in fr/en (read own orders, explain policies, open tickets, hand off to humans — never refunds or state changes); demand heatmap by zone and hour for operations; rules-based fraud scoring with a human review queue. Flag `aiSupport`. Add the test proving the agent cannot trigger refunds or state changes.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

### 9.2 AI Insights (admin on/off)
> Implement §18.10.1 (including profit-after-all-costs analysis, cost analysis and profit predictions from §16.36): master and per-capability switches in the Rules center, permissions and scope, analyses (orders, operations, finance, merchants, partners, customers, complaints/reviews, app health), predictions with confidence and backtest accuracy, recommendations with what/why/impact/risks and one-click drafts into the Pricing/Rules centers (never auto-applied), outcome tracking, plain-language questions on the read-only analytics store, daily/weekly reports and anomaly alerts, AiProvider interface, privacy filters and cost budget. Add the §16.40 AI Insights tests.
> 📄 *Read first:* CLAUDE.md + `docs/spec/16c-payments-money-channels.md`, `docs/spec/16z-tests-launch.md`, `docs/spec/18-growth-ai.md`

---

### 9.3 Personalisation, discovery and AI assistant (§18.13) — in stages
> **9.3a Data and preferences.** Merchant fields for ingredients, allergens ("unknown" allowed), dietary tags, portions and spice level; customer preference setup with consent for sensitive items; order context (for me / someone else / group); personalisation and reminder switches; recommendation event logging (impressions + outcomes, model/rules version, test-traffic separation); pharmacy data excluded.
> **9.3b Rules-based recommendations.** Candidate → scoring → re-ranking with hard eligibility checks, total-cost budget, allergy safety, variety and recency, explanations from real signals, feedback actions, sponsored labelling, cache invalidation, fallback when AI is off.
> **9.3c AI assistant.** fr/en assistant with authorised backend tools (search, prices, stock, fees, slots, booking status, basket proposal, scheduling/dining request, linked-transport offer), local dish synonyms, no invented facts, explicit confirmations, prompt-injection protection, human handoff.
> **9.3d Découvrir and reminders.** Discover tab (collections, comparisons, quizzes, verified merchant content, guides, wishlists, tap-to-play videos, meal planning), order progress always visible, low-data mode, no dark patterns; opt-in reminders with quiet hours and caps; merchant AI description drafts with review; admin quality review, content and sponsored management, model versions, experiments and rollback.
> **9.3e Learned ranking (only with evidence).** Add trained ranking when data and evaluation justify it; document which parts are rules vs models; A/B test; measure relevance, satisfaction, orders, repeat use, diversity, complaints, latency and cost.
> **9.3f Acceptance.** Run all §18.14 personalisation tests on real low-end phones, fr/en; report implemented, simulated and pending capabilities separately.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18-growth-ai.md`

---

## PHASE 10 — Reach and wallet
> Implement §18.11: low-data PWA for ordering and tracking; an accessibility pass across all five products (font scaling, screen-reader labels, contrast, tap targets); USSD/SMS reorders and parcel requests through a licensed aggregator interface (mock until contracted); Aurelius Pay as a PaymentProvider after its readiness checklist (§7.7): collections, refunds, payouts, top-ups, settlement import, optional balance display and account linking with consent. Keep stored-value wallet features disabled until e-money authorisation exists — only non-withdrawable promo credit and cashback. Flags `lowDataWeb`, `ussd`, `aureliusPayWallet`.
> 📄 *Read first:* CLAUDE.md + `docs/spec/03-payments-ledger.md`, `docs/spec/18-growth-ai.md`

---

## PHASE 11 — Services & Réservations (hotels, health, technicians)
Start after the pilot is stable. All switches and both fee types stay **OFF** until you decide. Each step: migrations, API contracts, interfaces, fr/en, tests, and a report separating implemented / simulated / still to connect.

### 11.1 YETARI Partner and booking core
> Read CLAUDE.md §18A. Evolve the Merchant app and portal into YETARI Partner with spaces and permissions per partner type; build BookingCore (instant vs request modes, confirmation codes, separate statuses, policy and price snapshots, idempotency, versions), module switches for hotels / health / each technician category, and linked transport purposes TO_HOTEL and TO_APPOINTMENT. Build the partner onboarding framework (§18A.10): sign-up and assisted invitation, configurable checklists per country/category, statuses, progress tracker, reviewer queues with category permissions and SLAs, test booking, re-verification and document expiry.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

### 11.2 Hotels
> Implement §18A.2 and hotel onboarding §18A.11: establishments, room types, photos, amenities, nightly availability with atomic multi-night reservation, rates and conditions, total-stay pricing with taxes, request/instant booking, arrivals/departures/no-shows, statements, PARTNER_SERVICE_PAYABLE; integration interface for future channel managers. Concurrency test for overlapping stays.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

### 11.3 Health appointments
> Implement §18A.3 and the full health onboarding §18A.12 (establishment authorisation, medical director, professional-order verification per professional, data processing agreement, informational-only listings with sponsored OFF, service-experience feedback only, least-privilege staff roles with mandatory 2FA, staff training, two-person go-live, monthly monitoring and yearly re-verification), with its launch checklist: emergency notice, establishments/services/professionals with licence verification, schedules and slots, booking for self or others with minimal data, the six statuses, confirm/refuse/reschedule/no-show, strict access control and logging, consent, exclusion from personalisation/ads/individual AI, drivers seeing no medical details.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

### 11.4 Technicians
> Implement §18A.4 and technician onboarding §18A.13 (skills, practical tests where required, regulated categories, insurance, training, probation): configurable categories, request with photos, multiple quotes with separated lines, validity, acceptance and scheduling, status tracking, in-app approval of extras, payment options and TECHNICIAN_PAYABLE, completion confirmation and dispute window, technician onboarding and skills, availability and zones, navigation, before/after photos, SOS and check-in/out.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

### 11.5 Partner subscription (OFF)
> Implement §18A.5: SubscriptionPlan, PartnerSubscription with all statuses, billed-entity rules, invoices, transition and notification flow, terms acceptance, payment authorisations, recurring only when supported and authorised, grace and suspension for new bookings only, admin preview before activation. Default OFF.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

### 11.6 Customer booking fee (OFF)
> Implement §18A.6–18A.7: BookingFeePolicy in the Pricing center, charge only after effective confirmation and once per booking, never for searches/refusals/expiry/quotes/notifications, no retroactivity, refunds when the partner cancels, duplicate correction. Default OFF.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

### 11.7 Acceptance
> Run all §18A.9 tests on separate devices in fr/en; report honestly.
> 📄 *Read first:* CLAUDE.md + `docs/spec/18A-services-bookings.md`

---

## Expansion gate
Before enabling any city beyond Douala or any other country: define and meet the pilot criteria in CLAUDE.md §15.

## Things only you (the founder) do
- Domain names (yetari.com / yetari.cm), trademark registration for "Yetari" (OAPI for Cameroon and the other member states, plus other markets later), social handles.
- Cameroon company registration, courier licence, pharmacy-partnership and data-retention requirements — confirmed with a local lawyer.
- Choose the payment aggregator; open sandbox, then production accounts.
- Decide cashRoundingStep, rider cash limit, delivery fees per zone.
- Google Play developer account; WhatsApp Business account.
- Sign the first merchants and partner pharmacies; recruit and train riders.
- Define the pilot success criteria for the expansion gate.
- Pay by a relative: confirm with your payment providers which countries and cards they really accept, and test a real payment from France, the USA and Canada before advertising it; decide link validity durations.
- Legal & security: decide the partner legal model with a labour lawyer (§16.49, CNPS/tax); book an external penetration test; confirm data-location rules and choose the hosting region; set parcel liability cap, insurance % and prohibited contents; legal age for restricted items; create the Apple developer account in the company's name.
- Onboarding health: get the exact list of documents (ministry authorisation, professional orders) from a health lawyer; decide how to verify registrations with the orders; prepare the health partner contract and data processing agreement; train your health reviewers.
- Services & Réservations: with lawyers, check rules for hotel bookings and tourist tax, health appointment platforms and health data, technicians' liability and licences; decide subscription prices and customer booking fee (both OFF until you choose); recruit first hotels, clinics and technicians.
- Cash policy: confirm thresholds for ride cash eligibility (completed rides, passenger rating), and whether partners (restaurants, hotels, clinics) accept pay-on-site.
- Payment changes: set the cut-off points and the pending-payment wait time at handover (§7.8).
- Aurelius Pay: build its API with sandbox, signed webhooks, status query, refunds, payouts and settlement reports so it plugs into Yetari's checklist (§7.7); obtain the CEMAC e-money authorisation before any wallet balance; sign a data-sharing agreement between the two companies.
- Languages: when you want Portuguese or Spanish, order professional translations (and legal review) of all texts; then enable them per country from the admin.
- Brand: provide the YETARI logo (navy/gold/white) with light/dark variants and app icons for the five products; optionally hire a designer to polish screens using §2B.
- Pilot: confirm the 3–5 launch neighbourhoods, merchant and rider targets, pilot duration and success criteria (§1A).
- Ownership: create every account (code, domains, cloud, Google Play, providers) in the company's name with you as Owner; set up a company password manager with 2FA; back up the app signing/upload key; make sure every developer contract includes IP assignment.
- Operations: set support hours, the escalation matrix and SLAs, the safety on-call roster, payout-account cooling-off period, cost budgets; prepare training content for merchants, riders and drivers.
- Launch: buy 4–5 real low-end Android phones for testing; sign off the launch after reviewing the §14A evidence.
- Money: with a lawyer and accountant, decide the legal model (Yetari as collecting agent or seller of record) shown on payment screens and receipts; set gas deposit amounts and forfeit period; assign who closes the day in finance.
- Costs: give FINANCE your monthly costs (salaries, rent, subscriptions, insurance, marketing) and the cost estimates to use until real figures arrive; choose how shared costs are allocated; set monthly budgets; ask your accountant for the corporate tax rate to use in estimates.
- Personalisation: ask merchants to fill in ingredients and allergens; build the local dish-name synonym list (ndolé, eru, poulet DG…); decide sponsored placement rules and prices; review privacy texts for allergies/diet with your lawyer.
- AI: choose the AI provider (with a data-processing agreement), the monthly AI budget, which AI capabilities to switch on, and who receives AI reports.
- Rules: review the default values of every rule in the Rules center before launch and decide which changes need a second approver.
- Prices: set all starting prices in the Pricing center (delivery, rides, commissions, rider/driver pay, fees, deposits), the approval threshold for big changes and the min/max guards.
- Rules: confirm cancellation fees and compensations per stage, exception timers, vehicle capacity limits and partner readiness thresholds per zone.
- Team: decide positions for your first team members and their money limits (refunds, credits).
- Dine-in: decide arrival buffer, minimum distance for the ride suggestion, dine-in no-show fee and hold time; onboard restaurants that accept reservations.
- Scheduling and self-pickup: set self-pickup fee (or discount), scheduling fee, scheduled-ride premium, hold times, no-show fee, slot capacity per store.
- Payments and identity: choose a card-capable provider and international payment partners for the diaspora; choose a KYC (face match) provider; set the neighbourhood price matrix, dispatch quality weights and flag thresholds.
- Eligibility: confirm with a lawyer whether moto riders/drivers legally need a licence or permit in each city (these become non-waivable GOVERNMENT rules), that the age and BEPC criteria are lawful, and that your insurance covers partners without a licence; decide who can approve waivers.
- Rides: with a lawyer, confirm the ride-hailing licence, driver/vehicle permit and insurance rules, and the areas where moto-taxis are banned; decide vehicle classes per city, fares, commission rates, surge cap, cancellation/no-show fees, commission debt limit; recruit and inspect drivers and vehicles (separately from delivery riders); dual role (one driver doing rides and deliveries) is on by default — decide whether to keep it.
- Stores: decide the store category list, the prohibited/restricted items list (with a lawyer), the missing-item response timeout and the commission rate per merchant type.
- Core: have an accountant confirm VAT treatment (which lines, prices tax-inclusive or not) and the invoice format; have a lawyer write Terms and Privacy Policy and the retention periods; set the complaint window, surcharge rules and caps, small-order threshold, quote validity, phone-visibility grace period and rider equipment/deposit policy; look for a call-masking provider in Cameroon.
- Growth phases: recruit the first online sellers; contact offices for lunch accounts; sign licensed gas distributors; choose a rider insurance partner; set referral rewards, Pass price and promo budget; find a licensed USSD aggregator; check e-money authorisation for Aurelius Pay with a CEMAC-zone lawyer.
