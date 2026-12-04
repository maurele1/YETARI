# CLAUDE.md — Yetari: multi-service delivery, shopping and rides platform (Cameroon first)

App name: **Yetari**. Read this file fully before any work, plus the spec files in `docs/spec/` that the current task needs (see the index at the end). When this file and code disagree, stop and ask.

## 1. What we are building
A delivery marketplace for restaurant meals, groceries, **products from any shop/boutique** (fashion, beauty, electronics, phones, home, baby, hardware, etc.), pharmacy items (from approved partner pharmacies only) and point-to-point parcels. Every merchant gets its own store and manages its own products, photos, stock and prices (§16.15). The platform also offers **rides** (moto-taxi, tricycle and car, like Yango) — §17. **Pilot: Douala, Cameroon** (3–5 dense neighbourhoods), then Yaoundé, then Bafoussam. Other countries stay disabled until they pass the expansion gate (§15).

Five products share one backend. **Delivery riders ("livreurs") and ride drivers ("chauffeurs") are two separate partner types** with separate apps, onboarding, dispatch pools, accounts and rules (§17.0):
1. **Customer app** (mobile) — browse, quote, order, pay, track, send parcels, give delivery code at handover; book rides.
2. **Rider app** (mobile) — **delivery riders only**: availability, delivery offers, navigation, call customer, pickup, handover with delivery code, mobile-money-at-the-door confirmation (cash collection only if cash on delivery is re-enabled, §7.9), earnings.
3. **Driver app** (mobile) — ride drivers (§17): availability, ride offers, navigation, ride PIN, fares, waiting timer, earnings, balance and top-up. Drivers also approved for deliveries switch to **Delivery mode** or **Both** in the same app (§17.0).
4. **YETARI Partner app** (mobile, formerly "Merchant app") + **YETARI Partner web portal** (inside the Next.js admin app, scoped by partner membership, for large catalogues and back-office work on a computer), with spaces and permissions per partner category: **merchants/stores** (store profile, products, photos, variants, stock, prices, promotions, orders, preparation, staff, sales; pharmacist prescription review), **hotels**, **health providers**, **technicians** (§18A).
5. **Admin dashboard** (web) — with separate Delivery and Rides sections — dispatch, merchants, zones/pricing, support, finance (reconciliation, refunds, payouts), audit, configuration.

**Glossary** — *YETARI Partner* (app/portal) = businesses and professionals: merchants, hotels, health providers, technicians. *Fleet partner* = delivery riders and ride drivers; where §9, §16.18, §16.19, §17 and `partner-core` say "partner", they mean fleet partners.

## 1A. Douala pilot scope (build this first)
The full spec stays, but **only this scope must be live for the first public pilot**. Everything else is built later behind feature switches (off).
- **Place**: Douala, 3–5 dense neighbourhoods (e.g. Akwa, Bonanjo, Bonapriso, Bonamoussadi, Makepe — final list by the founder).
- **Services**: restaurants, groceries, shops/boutiques, point-to-point parcels. **Services & Réservations (hotels, health, technicians, §18A): OFF.** **Delivery and pickup** (PICKUP). Scheduling for delivery/pickup if ready, otherwise ASAP only.
- **Payments**: MTN MoMo and Orange Money through one aggregator **from day one** (deliveries are paid online, §7.9); **cash only for pickup** (paid to the merchant). Rides are off in the pilot.
- **Products live**: Customer app (Android + light web ordering), Rider app (Android), YETARI Partner app + web portal (merchant space only), Admin dashboard. **Driver app, rides, pharmacy, gas, dine-in/linked rides, WhatsApp ordering, diaspora, errands, corporate, AI Insights, personalisation: OFF.**
- **Must-have foundations**: platform invariants (§2A), money checklist (§4A), ledger and cash reconciliation, Pricing and Rules centers (minimal version: edit by city/zone, versions, audit, rollback — simulator and two-approver can follow), onboarding with eligibility rules and **manual** ID check (automated face match optional), partner and customer flags, cases/complaints, ratings, receipts, KPI and profit reports, team access, audit log, security baseline (§16.41), load test (§16.42), backups, provider-outage fallbacks (§16.46), launch scenarios (§14A).
- **Targets for the pilot** (to be confirmed): 20–50 merchants, 30–60 riders, 8–12 weeks; success criteria recorded for the expansion gate (§15).

## 2. Product rules for Cameroon
- **Android first, low-end phones, weak data**: small bundles, compressed images, caching, retries, explicit offline states.
- **French by default, English supported.** All user-facing strings and error messages go through i18n. No hard-coded text.
- **Addresses**: GPS pin + landmark description (e.g. "derrière Total Bonamoussadi, portail bleu") + quartier + optional photo/voice note. Saved addresses. One-tap call between rider/driver and customer/recipient. A customer may give **only a neighbourhood/zone + landmark** instead of an exact pin when the service allows it (config `requireExactPin` per service, §16.23).
- **Phone number is identity** (+237, validated per country rules).
- **Cash policy (§7.9)**: cash is accepted **only when the customer goes to the partner** (pickup, dine-in, hotel, clinic — paid to the partner). Deliveries, parcels, errands, gas and technician visits are **paid online** (before or at the door by mobile money). Rides: cash only for customers whose history and rating allow it. All configurable in the Rules center.
- **Mobile money**: MTN MoMo and Orange Money via one aggregator behind our provider interface (§7).
- **Out-of-zone addresses are rejected** at quote time with a clear message.

## 2A. Platform invariants — rules that must hold across all five products (read first)
Every feature, now and later, must respect these. If a request conflicts with one, stop and ask.
1. **One identity, multiple permitted roles.** One `User` can hold several memberships (§10.1): e.g. customer + approved driver + approved rider. Merchant staff access only their authorised stores; staff only their scope (§16.25).
2. **Server-enforced permissions.** Every REST endpoint and every live-tracking/WebSocket subscription checks permissions on the server. Hiding a button protects nothing.
3. **Separate statuses.** Fulfilment, payment, assignment, ride, refund and payout statuses are independent state machines (§5, §7.5, §8.4, §17.4), each changed only by its own module and audited.
4. **Authoritative pricing.** Prices, fees, taxes and discounts are calculated only on the backend; the customer-approved quote is preserved (§16.7).
5. **Explicit price changes.** Any change after approval — substitution, missing item, extra errand spending, ride route/stop change, pharmacy change — goes through a `ChangeRequest` with the customer's approval (or their pre-chosen default) before it applies (§16.15, §18.4, §17.5, §5.5).
6. **Immutable order details.** Orders keep permanent snapshots of item names, options, prices, merchant name, **pickup and drop-off addresses** (pin, landmark, zone), fees, taxes and promotions, even if the merchant, customer or admin later edits catalogue, addresses or prices.
7. **Atomic stock and assignment.** Two customers can never buy the last reserved unit (§16.15); two riders/drivers can never obtain the same exclusive job (§9, §17.8).
8. **Repeat-safe requests.** Repeated taps, network retries and duplicate provider callbacks never duplicate orders, charges, refunds, ledger entries or payouts (§6, §7.3).
9. **Cancellation rules by stage.** Consequences are defined for every stage and actor (§16.26).
10. **Complete exception handling.** Every failure case has a defined path (§16.27).
11. **Service eligibility.** Partner approval, vehicle type and **capacity** decide which jobs a provider may receive (§16.28).
12. **Feature switches.** Services are enabled by country, city, zone and partner readiness (§16.29).
13. **One merchant per order (launch rule).** A cart/order contains items from one store only. Multi-merchant orders are a later feature and require the design in §16.30 first.
14. **Every price is managed from the admin dashboard.** No price, fee, rate, commission, deposit or payout rate is hard-coded; all come from the Pricing center (§16.38), are versioned, audited and recorded on each quote.
15. **Every business rule is managed from the admin dashboard.** Timers, limits, thresholds, eligibility, dispatch, cancellation, scheduling, safety and support rules come from the Rules center (§16.39) with the same governance as prices — except the locked protections listed in §16.39, which no one can switch off.
16. **Every part can be switched on/off independently.** Each service module (delivery, pickup, parcels, rides, pharmacy, gas, dine-in, etc.) can be turned off — by country, city, zone, or entirely — while all other parts keep working normally (§16.52). A module failure must not take down the others.

## 4. Money
- All amounts are **integer `amountMinor` + `currency`** (ISO 4217). Never floats. Use `BigInt`/`bigint` in DB for ledger columns and balances.
- For XAF, 1 minor unit = 1 XAF.
- **Rounding rules** (documented in `packages/money` with tests):
  - Percentages are in basis points (integer). `commission = roundHalfUp(subtotalMinor × bps / 10000)`.
  - Round once per computed line item, never on intermediate results.
  - Optional `cashRoundingStep` per country (to be decided by founder, e.g. 25 or 50 XAF) applied only to the final customer total for cash orders, with the difference recorded as an explicit rounding adjustment line.
- **No cross-currency arithmetic.** XAF and XOF (and any other) balances are kept in separate ledger accounts and never netted. Any function adding amounts asserts equal currency.

## 4A. Money handling checklist (must always hold)
1. **Before confirmation the customer sees** who is charging, what they pay for, who receives the money, and the full total (§16.31).
2. Money = integer `amountMinor` + currency; XAF and XOF never mixed (§4).
3. Cash **expected**, **collected**, **remitted/verified** and partner **earnings** are separate figures (§8.2).
4. Merchant earnings, rider/driver earnings, platform commission, payment processing fees, **deposits**, taxes and refunds are separate ledger accounts (§8.1, §16.32).
5. Append-only, auditable ledger; corrections only by reversal/adjustment entries (§8.1).
6. Payment results verified on the backend with the provider's documented verification (signature + server-side status query) (§7.3).
7. Amount, currency, order reference and provider/merchant account validated before any success (§7.3).
8. Webhooks deduplicated per **event**, not per payment, so later legitimate updates (e.g. success after pending, refund after success) still apply (§7.2) — follow the chosen provider's documentation (e.g. Notch Pay: signature verification + idempotent handling).
9. Late success after cancellation/expiry → reconciliation + refund, never silently accepted (§7.4).
10. Digital collections paid out only after **settlement** is confirmed available (§8.3).
11. Payouts funded by cash only after the **cash remittance is verified** (§8.3).
12. Payout approval, submission, confirmation and failure tracked separately (§8.4).
13. Partial refunds, cash refunds, cancelled-trip charges and refundable deposits (e.g. gas cylinders) are defined (§7.5, §16.26, §17.6, §16.32).
14. **Daily reconciliation** of provider statements, bank movements, rider/driver cash and internal records (§16.33).
15. Aurelius Pay (and every provider) stays replaceable behind the `PaymentProvider` interface; Yetari works fully without it and adds it later without core changes (§7.1, §7.7).

## 11. Tech stack (pinned)
- Runtime: **Node.js 24 LTS** by default; evaluate Node 26 LTS in Phase 1 and switch only if every dependency passes. Pin with `.nvmrc` and `engines`.
- Monorepo: pnpm workspaces + Turborepo, TypeScript strict. **Lockfile committed.** Exact versions for NestJS, Expo SDK, Prisma, React Native, Next.js; document them in `docs/runtime.md`.
- Mobile: React Native + Expo (3 apps), Expo Router, EAS Build (Android).
- Admin: Next.js + Tailwind.
- API: NestJS, REST + Socket.IO.
- DB: PostgreSQL 16 + PostGIS. Prisma ORM.
- Redis + BullMQ for queues (webhooks, dispatch timeouts, notifications).
- Maps behind `MapsProvider`; push via Expo Notifications; SMS behind `SmsProvider`.
- Private + public S3-compatible buckets. Sentry for errors.

### 11.1 Prisma + PostGIS
- Spatial columns via `Unsupported("geography(Point, 4326)")` for points and `Unsupported("geography(MultiPolygon, 4326)")` for zones; SRID 4326 everywhere.
- Spatial columns, GIST indexes and partial unique indexes are created in **hand-written SQL migrations** checked into `prisma/migrations`.
- Spatial reads/writes via `$queryRaw` / `$executeRaw` **tagged templates only** (parameterised; never string-concatenated SQL), wrapped in a `GeoRepository`.
- Nearby riders: `ST_DWithin(location, point, radiusMeters)` ordered by `ST_Distance`. Zone membership: `ST_Covers(zone.area, point)`.
- Spatial tests run against a **real PostGIS** container, not mocks.

### 11.2 Shared backend services
Quoting/pricing, order creation, and state transitions live in backend services used by the apps, admin and the future WhatsApp integration. Clients never compute authoritative prices.

## 13. Repo structure
```
apps/ customer | rider | driver | partner (Expo; YETARI Partner) · admin (Next.js, incl. partner web portal) · api (NestJS)
packages/ shared-types · money · i18n · ui · api-client · config (incl. countries/) · partner-core (shared by rider and driver apps: login, location, offers UI, documents, SOS)
infra/ docker-compose.yml
docs/ runtime.md · state-machines.md · payments/<provider>.md · phase-reports/
```

## 19. Working rules for Claude Code
- Explain any new dependency before adding it.
- Small, reviewable commits.
- At the end of each phase write `docs/phase-reports/phase-N.md` with: implemented functionality; simulated or pending integrations; commands that actually run; checks executed and their results; remaining work before the next milestone. Do not claim anything works without having run it.

## Spec index — where each section lives
Section numbers (§) are global and unchanged. CLAUDE.md holds the core; details are in `docs/spec/`. **Before working on a step, read CLAUDE.md fully plus every spec file that contains a section the step references** (BUILD_PLAN.md lists them per step). If two files seem to disagree, stop and ask.

§16 (Core completeness, built in Phases 1–2) is split across `16a`–`16d` by theme, with its tests in `16z`.

| File | Sections |
|---|---|
| CLAUDE.md (this file) | §1, §1A, §2, §2A, §4, §4A, §11, §13, §19 |
| docs/spec/01-design-settings.md | §2B, §2B.1, §2B.2, §2B.3, §2B.4, §2B.5, §2C, §2C.1, §2C.2, §2C.3, §2C.4, §2C.5, §2C.6 |
| docs/spec/02-config-orders.md | §3, §5, §5.1, §5.2, §5.3, §5.4, §5.5, §5.6, §6 |
| docs/spec/03-payments-ledger.md | §7, §7.1, §7.2, §7.3, §7.4, §7.5, §7.6, §7.7, §7.8, §7.9, §8, §8.1, §8.2, §8.3, §8.4 |
| docs/spec/04-dispatch-security.md | §9, §10, §10.1, §10.2, §10.3, §10.4, §10.5 |
| docs/spec/05-field-conditions.md | §12, §12.1, §12.2, §12.3, §12.4, §12.5, §12.6, §12.8, §12.7 |
| docs/spec/16a-commerce-orders.md | §16.1, §16.2, §16.3, §16.4, §16.7, §16.8, §16.9, §16.15, §16.16, §16.24, §16.26, §16.27, §16.30, §16.37, §16.44, §16.48 |
| docs/spec/16b-partners-dispatch-location.md | §16.5, §16.6, §16.18, §16.19, §16.20, §16.21, §16.22, §16.23, §16.28, §16.47, §16.49 |
| docs/spec/16c-payments-money-channels.md | §16.17, §16.31, §16.32, §16.33, §16.34, §16.36, §16.45, §16.53 |
| docs/spec/16d-platform-admin-ops.md | §16.10, §16.11, §16.12, §16.13, §16.25, §16.29, §16.35, §16.38, §16.39, §16.41, §16.42, §16.43, §16.46, §16.50, §16.51, §16.52 |
| docs/spec/16z-tests-launch.md | §14, §14A, §15, §16.40 |
| docs/spec/17-rides.md | §17, §17.0, §17.1, §17.2, §17.3, §17.4, §17.5, §17.6, §17.7, §17.8, §17.9, §17.10, §17.11, §17.12, §17.13 |
| docs/spec/18-growth-ai.md | §18, §18.1, §18.2, §18.3, §18.4, §18.5, §18.6, §18.7, §18.8, §18.9, §18.10, §18.11, §18.13, §18.14 |
| docs/spec/18A-services-bookings.md | §18A, §18A.1, §18A.2, §18A.3, §18A.4, §18A.5, §18A.6, §18A.7, §18A.8, §18A.10, §18A.11, §18A.12, §18A.13, §18A.9 |
