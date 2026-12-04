# Yetari spec — Reports, audit, production ops, legal/privacy, team access, switches, Pricing and Rules centers, security, load, hosting, outages, iOS/web, API contracts, module independence
Part of **§16. Core completeness (built in Phases 1–2)** — these are part of the core product, not optional growth features. Section numbers are global; see the index in CLAUDE.md.

### 16.10 Reports and KPIs
Admin dashboard, filterable by city/zone/date, exportable to CSV:
- Orders per day by type, gross order value, average and p90 delivery time (placed → delivered), merchant acceptance time
- **Orders per rider per hour**, rider utilisation, on-time rate vs ETA
- Cancellation rate by reason and by actor; complaint rate by category
- Outstanding rider cash; refunds and credits cost
- Profit after all costs (actual and estimated) per order, service and city (§16.36)
These metrics feed the expansion gate (§15).

### 16.11 Admin audit log
`AdminAuditLog` for every privileged action outside order transitions: configuration, zones, fees, surcharges, feature flags, merchant/rider status changes, permission changes, finance approvals, payouts, case resolutions, access to sensitive files and phone numbers. Fields: actor, action, target, before/after, reason, timestamp, IP. Append-only.

### 16.12 Production operations
- Environments: **dev, staging, production** with separate databases, secrets and payment sandbox/production accounts.
- CI on every change: lint, typecheck, unit tests, PostGIS integration tests, end-to-end smoke test of the order journey (pickup paid on site + delivery paid online). No merge if CI fails.
- Database migrations run through the pipeline, reviewed, with a rollback plan.
- Automated daily backups + point-in-time recovery; a **restore is actually tested** at least monthly.
- Monitoring and alerts: Sentry errors, uptime checks, queue backlog, webhook failures, dispatch failures (orders with no rider), merchant non-response. Alerts reach the operations phone.
- Structured logs that never contain secrets, OTPs, delivery codes or full payment data.
- **Minimum app version** endpoint: mobile apps show a forced or optional update screen. API versioning so old apps don't break silently.
- Feature flags can be rolled out per city. Rate limiting on public endpoints.

### 16.13 Legal and privacy
- Versioned Terms of Service and Privacy Policy (fr/en); acceptance recorded (version + timestamp) at sign-up and again when they change. Marketing consent separate and optional.
- **Account deletion**: personal data anonymised; financial, tax and audit records kept as long as the law requires.
- **Data export** on request. Retention periods per data type in config.
- Texts and retention periods to be written/confirmed by a lawyer under Cameroon's personal data protection law.

### 16.25 Team access management (admin staff)
Goal: the founder can give each team member access matching their position in a few clicks, and remove it instantly.

**Positions (ready-made role templates)** — each is a named set of permissions; the founder can edit them or create new ones:
| Position | Main access |
|---|---|
| Owner / Super admin | everything, including team access and settings |
| Country manager | everything for their country, except team access to other countries |
| City / operations manager | live map, dispatch, orders, rides, riders/drivers, merchants for their city |
| Dispatcher | live map, manual dispatch and reassignment |
| Support agent | customer/partner cases, refunds up to a limit, read orders and rides |
| Support lead | support + larger refunds, approve credits, hide reviews |
| Finance | ledger, reconciliation, payouts, invoices, refunds above limits, commission debts |
| Onboarding manager | applications, ID verification, eligibility, waivers (with second approver) |
| Merchant manager | merchant/store approval, catalogue moderation, merchant commissions |
| Pricing manager | fees, neighbourhood price grid, surcharges, surge caps, service fees |
| Safety officer | SOS and safety incidents, partner flags and holds |
| Marketing | promotions, referrals, Pass, notifications campaigns |
| Analyst / Auditor | read-only reports, exports and audit log; no personal data unless granted |

**Permissions model**
- Permissions are per module and action: `VIEW`, `EDIT`, `APPROVE`, `EXPORT` (e.g. `payouts.APPROVE`, `pricing.EDIT`, `orders.VIEW`). Sensitive data has separate permissions: `personalData.VIEW`, `idDocuments.VIEW`, `phoneNumbers.VIEW`.
- Each staff membership has a **scope**: whole platform, a country, a city (or several).
- Money limits per position (e.g. support can refund up to X FCFA; above needs Support lead or Finance).
- **Separation of duties**: the person who requests a payout, waiver, price change or large refund cannot approve it themselves.
- Enforced on the server for every API call and live screen (§10.1); the dashboard hides menus the person cannot use.

**Giving access**
- "Équipe / Team" page: **Invite member** → name, email/phone, position(s), scope, optional **end date** (temporary access, e.g. a contractor for 2 weeks).
- Invite link by email/SMS; the person sets up sign-in with **mandatory two-step verification** for staff (code or authenticator app) and must accept staff confidentiality terms.
- Granting Owner, Country manager or Finance requires confirmation by an Owner (and a second Owner if more than one exists).

**Changing and removing access**
- Change position or scope at any time; takes effect immediately.
- **Suspend** (temporary) or **Remove** (permanent): all sessions and devices are logged out at once, API tokens revoked, scheduled exports stopped. Their past actions stay in the audit log with their name.
- Access with an end date expires automatically.
- The last Owner cannot be removed or downgraded.
- **Access review**: a monthly list of who has what access and when they last used it, with one-click removal of unused access.

**Visibility**
- Each staff member's profile shows their positions, scopes, last sign-in, devices, and their recent actions.
- Every grant, change, suspension and removal is recorded in the admin audit log (§16.11) with who did it and why.

### 16.29 Feature switches and readiness
- Every service and feature flag can be set at **country → city → zone** level (most specific wins), with an audit reason (§16.11).
- **Partner readiness gate** per service and zone: a service shows as available to customers only when enough eligible partners are approved and currently online (config: minimum approved and minimum online, e.g. ≥ 10 approved and ≥ 2 online). Below the threshold the service is shown as "temporarily unavailable" (or scheduling-only), instead of accepting orders nobody can fulfil.
- **Merchant readiness**: stores appear only when approved, open, with at least one active in-stock product and within a zone where delivery or self-pickup is enabled.
- Kill switch per service/zone for emergencies (e.g. floods, unrest), effective immediately for new orders; in-progress jobs continue or are handled by support.

### 16.35 Operations founders often forget
**Lifecycle of merchants and partners**
- Merchant: APPLIED → VERIFIED (business documents, owner ID §16.21, payout account) → TRAINING (merchant app/portal training, order-handling rules; completion recorded) → LIVE → SUSPENDED (reason, end date) → REACTIVATION_REVIEW → LIVE, or OFFBOARDED (stock hidden, final statement and payout, data retained per §16.13).
- Riders/drivers: same pattern (§16.5, §17.3) with **reactivation**: after suspension or long inactivity (config, e.g. 60 days) → re-check documents, selfie re-verification, refresher training if rules changed, then reactivated by ONBOARDING_MANAGER (audited).
- Training content per role (videos/quizzes) with versioning; new mandatory training can be assigned to everyone and blocks offers until completed by a deadline.

**Changes to vehicles and payout accounts**
- Vehicle change/addition → new vehicle documents and photos → re-approval before it can be used; the old vehicle is deactivated.
- **Payout account change** (mobile money number, bank account) → step-up verification (PIN + code, or selfie), notification to the old contact, **cooling-off period** (config, e.g. 48 h) before payouts go to the new account, FINANCE review above thresholds. All changes audited. Prevents account-takeover payout theft.
- Phone number change → verification of both old and new where possible, otherwise support identity check.

**Safety response (staffed)**
- On-call **safety roster** in admin (who is on duty, phone, backup) covering all hours rides/deliveries operate; SOS/incident alerts go to the on-duty person by push + SMS + call, escalate to backup and then to Country manager if not acknowledged within X minutes.
- Incident playbooks (accident, assault, harassment, robbery, medical, lost passenger contact): steps, who to call, local emergency numbers, what to tell the customer/partner, evidence to keep. Response times tracked as KPIs.
- Trip sharing (§17.9) and incident reporting from both apps after the trip as well.

**Customer support operations**
- Support hours per channel (in-app chat, WhatsApp, phone) in config and shown in the apps; outside hours: AI agent (§18.10) for information, urgent categories (safety, active order problems) always routed to on-call staff.
- **Escalation matrix**: case type × severity → first owner, SLA, next escalation (support agent → support lead → ops/finance/safety → Country manager).
- Saved replies (fr/en), case notes, customer history view; satisfaction rating after resolution.

**Ownership and access to critical assets**
- All accounts in the **company's name**, owned by the founder with Owner-level access: source code organisation (e.g. GitHub), domains and DNS, cloud and database, Google Play developer account (and Apple later), app **signing keys** (Play App Signing + backed-up upload key in a secure vault), payment/SMS/WhatsApp/maps/KYC/email provider accounts, monitoring and analytics.
- Company password manager with 2FA on every account; a documented **break-glass** procedure; no personal accounts of developers holding production assets.
- Contracts with developers/contractors include **IP assignment** to the company; access removed at end of contract (§16.25).
- `docs/assets-register.md` lists every account, owner, renewal date and recovery method.

**Monitoring and cost control**
- Crash reporting for all apps and the API (Sentry), failed background job alerts (queues, webhooks, payouts, reconciliation), payment discrepancy alerts (§16.33 thresholds), dispatch failure alerts.
- **Cost monitoring**: monthly budgets and alerts for cloud, maps/routing calls, SMS/WhatsApp messages, KYC checks, email; usage per order shown in the margin report.

**Store release and compliance**
- Signed Android builds via EAS; staged rollout on Google Play (e.g. 5% → 20% → 100%) with crash monitoring and the ability to halt; separate internal/test tracks.
- Store listings in fr/en; **Data safety** form and privacy policy URL accurate to what the apps collect (location in background, photos, ID, payments); background location declaration for rider/driver apps.
- **Account deletion** available in-app and via a public web link, as Google Play requires (§16.13).
- Rollback: API deployments can be rolled back to the previous version; database migrations are backward compatible for one release; mobile releases controlled by staged rollout and minimum-version rules (§16.12).

### 16.38 Pricing center (all prices managed from the admin dashboard)
One admin section, **Tarifs / Pricing**, where authorised staff (§16.25: Pricing manager, Country manager, Owner; Finance for taxes and payout rates) manage **every** price. Code contains no prices — only rules read from here.

**Catalogue of managed prices** (each with its own screen, all in one place):
| Area | Prices managed |
|---|---|
| Delivery | delivery fee by distance bands or neighbourhood matrix (§16.16), minimum fee, small-order threshold and fee, service fee, surcharges (rain/night/peak) and caps, size/weight supplements, return-to-merchant fee |
| Parcels & seller COD | price by size/weight and distance or zone, COD collection fee, return-to-seller fee |
| Rides | per class: base, per km, per minute, minimum fare, booking fee, waiting fee and free minutes, airport/fixed routes, neighbourhood matrix, surge rules and caps, cancellation and no-show fees, scheduled-ride premium |
| Scheduling, pickup, dine-in | scheduling fee, pickup fee/discount, dine-in no-show fee, hold times (§16.24, §16.37) |
| Errands, gas | errand service fee, budget-cap rules, gas delivery fee, **cylinder deposit amounts** (§16.32) |
| Commissions | merchant commission by merchant type / category / specific merchant / branch; driver ride commission by city/class; seller COD commission |
| **Partner earnings** | rider pay per delivery (base + distance + waiting + bonuses), driver earnings = fare − commission, minimum guaranteed per job, incentives (§18.8), cancellation compensation (§16.26) |
| Loyalty & marketing | Pass/subscription price and benefits, referral rewards, promo budgets and caps, featured-placement fees |
| Corporate | negotiated rates and discounts per organisation (§18.3) |
| Payments | customer-facing payment fees (if any), cash rounding step (§4), payout fees |
| Taxes | tax rates and applicability (§16.1) — FINANCE only |
| Cancellations | cancellation fees and compensations by stage (§16.26) |
| Merchant product prices | owned by merchants (§16.15); admin can **view**, and **edit on the merchant's behalf** only with the merchant's authorisation or for a correction, with notification to the merchant and audit |

**How every price works**
- **Scope** with most-specific-wins: country → city → zone/neighbourhood → merchant type → merchant → branch; plus service/vehicle class and optional **time rules** (day of week, hours, holidays).
- **Effective dates**: changes can take effect now or be **scheduled** (e.g. new fares from 1 March 06:00); history of every version kept.
- **Preview / simulator**: before saving, see example quotes (e.g. Akwa → Bonamoussadi moto at 20:00) with old vs new price, and how many active zones/merchants are affected.
- **Approval**: changes above a configurable threshold (e.g. > 15% change, or any commission/tax change) need a second approver (Owner or Country manager); separation of duties (§16.25).
- **Rollback**: one click to restore a previous version (creates a new version, audited).
- **Bulk**: import/export CSV/Excel for matrices and fee tables, with validation preview.
- **Guards**: min/max limits per price type to catch typos (e.g. a moto fare of 50 000 FCFA is blocked unless confirmed).
- **Never retroactive**: accepted quotes, scheduled bookings and existing orders keep their prices (§16.7); every quote/order/ride records the price rule IDs and versions used.
- Every change in the admin audit log (§16.11) with who, what, before/after, reason, approver.

### 16.39 Rules center (all business rules managed from the admin dashboard)
Admin section **Règles / Rules** next to the Pricing center (§16.38), with the **same governance**: scopes with most-specific-wins (country → city → zone → merchant type → merchant → branch, plus service/vehicle class/role and time rules), effective dates and scheduled changes, versions and history, preview of impact, min/max guards, second approver above thresholds, one-click rollback, CSV import/export where useful, and every change audited (§16.11). Permissions per rule group (§16.25).

**Rule registry** — every rule is declared once in code with: key, group, type (number, duration, percentage, boolean, list, polygon, schedule), default, allowed min/max, allowed scope levels, description fr/en, required permission, whether a second approval is needed. The admin screens are generated from this registry, so a new rule added by a developer automatically appears in admin. **CI fails if code reads a business constant that is not in the registry.**

**Rule groups (non-exhaustive — every rule mentioned anywhere in this spec belongs to one)**
| Group | Examples |
|---|---|
| Services & switches | feature flags per country/city/zone (§16.29), readiness thresholds, kill switches, launch checklists (§12.6) |
| Zones & maps | operating zones, pricing neighbourhoods, restricted areas, night zones (§16.22) |
| Orders & quotes | quote validity, merchant acceptance timeout, auto-pause after missed orders, missing-item response timeout, complaint window, return window |
| Scheduling, pickup, dine-in | min/max advance booking, cutoffs, slot capacity, hold times, arrival buffer, dine-in limits (§16.24, §16.37) |
| Dispatch & matching | offer timeout, start/max radius and steps, comparable-distance window, quality score weights, fairness limit, location freshness, new-partner neutral score (§9, §16.18, §17.8) |
| Cancellations & exceptions | free windows, stage rules, exception timers and escalations (§16.26, §16.27) |
| Capacity & eligibility | vehicle size/weight limits, seats, equipment requirements (§16.28); eligibility rule sets and waiver settings (§16.5.1) |
| Partner quality & flags | rating thresholds, complaint thresholds, auto-flag rules on/off, HOLD conditions, inactivity before reactivation, mandatory training deadlines (§16.19, §16.35) |
| Cash & money limits | rider cash limit, driver commission debt limit, refund limits per position, payout cooling-off, reconciliation thresholds (§8, §16.25, §16.33) |
| Safety | SOS escalation times, route-deviation thresholds, night rules, selfie re-check frequency (§17.9, §16.35) |
| Support | hours per channel, SLAs, escalation matrix (§16.35) |
| Sign-in & security settings | OTP expiry and limits, PIN lockout, trusted-device rules, staff 2FA method (§10.2, §16.20) — within locked minimums |
| Privacy & retention | retention periods per data type, phone-visibility grace period (§16.6, §16.13) — within legal minimums |
| Notifications | reminder timings, channels per event, templates (§16.37.10, §16.34) |
| Loyalty & marketing | referral conditions, Pass conditions, promo rules (§18.7) |

**Locked protections — never configurable, cannot be disabled from admin** (changes only by code review and release):
- Server-side permission checks on every API and live subscription; tenant/scope isolation.
- Payment success only after backend verification; amount/currency/reference/account checks; webhook signature verification; idempotency on money-moving actions.
- Append-only ledger; no edits or deletes of financial entries; closed accounting days stay closed.
- Delivery codes and ride PINs never exposed to rider/driver APIs; secure code generation.
- Atomic stock and assignment (no overselling, no double assignment); one active job per partner can only be relaxed via the batching feature with its own safeguards.
- GOVERNMENT eligibility rules not waivable without a legal reference (§16.5.1); launch checklist required for regulated services (§12.6).
- Separation of duties and two-step verification for staff; last Owner protection (§16.25).
- Audit logging itself; encryption of sensitive data; secrets (API keys, signing keys) are never visible or editable in the dashboard — they live in the secret manager.
- Minimum security floors (e.g. OTP expiry cannot exceed a maximum, PIN lockout cannot be turned off, retention cannot go below legal minimums) — admin can tighten but not loosen beyond the floor.

### 16.41 Security programme
- Threat model per product; checklist based on OWASP ASVS / Mobile (MASVS) reviewed each phase.
- CI: dependency vulnerability scanning, secret scanning, static analysis; builds fail on critical findings.
- **Penetration test** by an external party before the public launch and yearly, plus after major payment/auth changes; findings tracked to closure.
- Rider/driver/YETARI Partner apps: detect rooted/emulated devices and fake-GPS apps (warn/flag, §16.19); secure storage for tokens; optional certificate pinning.
- WAF/DDoS protection and rate limiting on public endpoints; admin dashboard behind staff 2FA (§16.25) and optional IP allow-list.
- **Security incident and data-breach response plan** (`docs/security/incident-response.md`): roles, containment, evidence keeping, rotation of secrets, notification of authorities and affected users within the delays required by Cameroonian law (and other countries' laws when expanding), post-incident review. Rehearsed once before launch.
- Public channel to report vulnerabilities (security@ email).

### 16.42 Load and performance testing
- Performance budgets: API p95 < 500 ms for quote/order/status endpoints, app cold start < 4 s on a 2 GB RAM phone, tracking update latency < 10 s.
- Load tests (e.g. k6) simulating **10× the expected peak** (lunch rush, Friday evening, Christmas/New Year, big promotions): browse, quote, order, payment callbacks, dispatch, location updates, WebSocket connections.
- Run before launch, before each major promotion and before opening a new city; results and bottlenecks recorded in phase reports.

### 16.43 Hosting and data location
- Choose the cloud region by measured latency from Douala/Yaoundé and by data-location rules (to be confirmed with a lawyer under Cameroonian data protection law); candidates: an African region (e.g. Johannesburg/Cape Town) or a European region (e.g. Paris/Frankfurt).
- CDN for images and static content; backups stored in a **second region**; document the choice in `docs/runtime.md`.

### 16.46 Provider outages and fallbacks
- Health checks for every external provider (each payment method, SMS, WhatsApp, email, maps/routing, KYC, push, AI). Status visible in admin; ops alert on failure.
- Automatic fallbacks: a failing payment method is hidden with a message and other methods offered; SMS codes fall back to WhatsApp/email codes; routing failure → neighbourhood pricing or flagged estimate (§12.2); KYC failure → manual review queue; push failure → SMS for critical events; AI failure → normal flows (§18.13.11).
- In-app status banner for customers/partners when a service is degraded; pending payments during an outage stay PENDING and are reconciled (§16.33), never assumed.

### 16.50 iOS and web customer access
- **Customer app on iOS** (same Expo code) before enabling diaspora ordering (§18.2) and ideally soon after the pilot: Apple developer account in the company's name, App Store privacy labels, in-app account deletion, review guidelines.
- **Light web ordering** (browse, order, track, pay) available from the pilot for customers without the app and for sharing links (merges with the low-data PWA, §18.11).
- Rider, driver and YETARI Partner apps stay Android-first; partners also have the web portal.

### 16.51 API contracts
- OpenAPI specification is the source of truth for the REST API; the typed `api-client` is generated from it; breaking changes need a new API version (§16.12). WebSocket events documented with versioned schemas.

### 16.52 Module independence and on/off switches
**Goal**: given Yetari's size, every part can be switched **on or off** independently from the admin dashboard, and when one part is off or broken, **everything else keeps working**.

**Switchable modules** (each a master switch in the Rules center, §16.39, at platform → country → city → zone level, with audit reason):
| Module | Depends on (must be on) | When switched off |
|---|---|---|
| Restaurant delivery | ordering core, delivery dispatch | Restaurant tab shows "Indisponible"; pickup/dine-in can stay on |
| Grocery, Shops/boutiques | ordering core | Category hidden; other categories unaffected |
| Pickup (PICKUP) | ordering core | Option hidden at checkout |
| Dine-in | ordering core | Option hidden; existing reservations honoured |
| Scheduling | ordering core | "Maintenant" only; existing scheduled orders honoured |
| Parcels | delivery dispatch | Parcel tab hidden |
| Seller COD | parcels | Seller tools read-only |
| Errands | delivery dispatch, payments | Hidden |
| Pharmacy | ordering core, private files | Hidden; prescriptions kept private |
| Gas | ordering core, deposits | Hidden; deposit refunds still possible |
| Rides (each vehicle class separately) | rides dispatch, Driver app | Ride tab or class hidden; delivery unaffected |
| Linked transport ("Repas + Trajet") | rides + pickup or dine-in | Transport offer not shown; orders unaffected |
| Pay by a relative (and each channel/invoice type) | invoices, payments | Option hidden; existing links disabled, paid invoices unaffected |
| Each payment method (cash, MTN MoMo, Orange Money, cards, bank, diaspora partners, Aurelius Pay) | payments core | Method hidden; others offered |
| WhatsApp ordering, USSD, web ordering | ordering core | Channel replies "service indisponible" with app link |
| Diaspora ordering, corporate accounts, group orders | ordering core, payments | Hidden |
| Referrals, Pass, promotions, sponsored placements | pricing | Hidden; already-earned credits stay valid |
| AI support, AI Insights, personalisation, assistant, Découvrir, reminders | AI provider | Normal flows only (§18.13.11) |
| Hotels · Health appointments · Technicians (each category separately) · Partner subscription fees · Customer booking fees | booking core, payments | Section hidden or fee not applied; existing bookings honoured (§18A) |
| Each whole app: Customer, Rider, Driver, YETARI Partner (maintenance mode) | — | App shows a maintenance message with expected time; other apps keep working |

**Rules**
- **No hidden dependencies**: modules communicate through defined interfaces/events; each module declares its dependencies in the registry. Switching on a module whose dependency is off is blocked with a clear message; switching off a module warns which dependent modules will also become unavailable (e.g. turning off Rides disables Linked transport).
- **In-progress work is honoured**: switching off stops **new** orders/bookings only; active orders, rides, payments, refunds, payouts and support cases continue to completion. Optional "drain" mode: stop new work, let current work finish, then fully off.
- **Apps adapt automatically**: the apps read the module switches from the server (cached, refreshed on start and periodically) and hide or grey out unavailable sections with a short explanation; no app update needed.
- **Failure isolation**: each module has its own background queues and workers; external calls use timeouts and circuit breakers; one module's errors or overload (e.g. ride dispatch, a payment provider, AI) cannot block ordering, delivery or the other modules. Health status per module in admin (§16.46).
- **Automatic protection (optional per module)**: if a module's error rate passes a threshold, it can switch itself to "degraded" (new requests paused) and alert ops — never silently, always visible in admin and audited.
- **Code structure**: each module is a separate backend module (own folder, services, migrations, tests) behind the shared core (accounts, payments, ledger, pricing, rules, dispatch engine, notifications); modules may be extracted into separate services later without changing apps.
- **Tests — "switch matrix"**: for each module, CI runs the core end-to-end journeys with that module **off** (and with its dependency off) and verifies every other module still works; plus a test that in-progress jobs finish after a switch-off.
