# Phase 1 report: Foundation and complete cash-delivery journey

Updated at the end of each step (CLAUDE.md §19). Only what was actually run is claimed.

---

## Step 1.1: Monorepo and runtime (2026-12-04)

### Implemented

- **Monorepo**: pnpm 10 workspaces + Turborepo 2, TypeScript 6 strict, exact versions, committed lockfile. Node 24.23.0 pinned in `.nvmrc` and `engines` (with `engine-strict`). Details: [docs/runtime.md](../runtime.md).
- **Apps**
  - `apps/api`: NestJS 12. `GET /health` reports database, PostGIS and Redis status: HTTP 200 when all are up, 503 with the same body when degraded. Never returns connection strings. Environment validated at startup by `@yetari/config` (zod).
  - `apps/admin`: Next.js 16 + Tailwind 4 (admin dashboard + future partner web portal). Home page shows service status from `/health`, in French or English from `Accept-Language`.
  - `apps/customer`, `apps/rider`, `apps/driver`, `apps/partner`: Expo SDK 58 + Expo Router. Each has its store name (YETARI, YETARI Rider, YETARI Driver, YETARI Partner), Android package `cm.yetari.*`, bundled Inter, a home screen built only from design-system components and translated strings, and an API status badge with an explicit "unavailable" state.
- **Packages**
  - `@yetari/ui`: YETARI design system (§2B). Tokens for colours, typography (Inter), 4/8-pt spacing, radius 8/12/16, discreet shadows, touch targets. React Native components: `Text`, `Button` (gold primary with navy text, outlined secondary, text), `Card`, `StatusBadge` (icon + text, never colour alone), `BottomNav` (icons with labels, gold active marker on navy), `Header`. Tailwind preset generated from the same tokens for the web.
  - `@yetari/i18n`: fr (default) / en catalogues, locale resolution, translator; test that every language has exactly the French keys.
  - `@yetari/config`: server environment schema; Cameroon country facts (XAF, +237, fr).
  - `@yetari/shared-types`, `@yetari/api-client` (typed `/health` call with timeout), `@yetari/money` and `@yetari/partner-core` as foundations for later steps.
- **Design guards**
  - CI contrast check (`pnpm check:contrast`): every allowed token pair must meet WCAG AA 4.5:1; "gold on white/background" must stay listed as forbidden.
  - ESLint rule rejects hard-coded hex colours outside the token files.
- **Infrastructure**: `infra/docker-compose.yml` with `postgis/postgis:16-3.5` (also creates a separate `yetari_test` database) and `redis:7.4-alpine`, with health checks. `pnpm dev` = `docker compose up --wait` then all apps.
- **Environments** (§16.12): `.env.example` (placeholders) for local use, and `config/env/.env.{development,staging,production}.example` with a README on separate databases, secrets and payment accounts per environment.
- **CI** (`.github/workflows/ci.yml`): contrast check, lint, typecheck, unit tests; integration tests against real PostGIS + Redis service containers; full build; plus an informational Node 26 job.

### Simulated or pending

- **Docker was not available in the build environment**, so `pnpm infra:up` and the Docker part of `pnpm dev` were not run. Instead, the same checks ran against a locally installed PostgreSQL 16.15 + PostGIS 3.4.2 and Redis 7.0.15. CI uses the pinned Docker images.
- **The GitHub Actions workflow has not run yet**; it will run on the pull request for this step.
- Not part of 1.1 and left for later steps: Prisma and the GeoRepository (1.2), Socket.IO gateway with auth guards (1.3), OpenAPI-generated client (1.4), Sentry, minimum-app-version endpoint and rate limiting (2.6/2.9), EAS Build profiles (2.4), YETARI logo and app icons (from the founder).
- An end-to-end smoke test of the order journey (§16.12) can only exist once orders exist (1.4 onwards).

### Commands actually run and results

| Command                                                                                      | Result                                                                                                                                   |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                                               | OK, 1010 packages resolved                                                                                                               |
| `pnpm turbo run lint typecheck test`                                                         | 35/35 tasks passed                                                                                                                       |
| Unit tests                                                                                   | ui 26, i18n 6, config 4, api 3: all passed                                                                                               |
| `pnpm check:contrast`                                                                        | 15/15 passed (e.g. navy on gold 7.94:1, white on navy 14.64:1, secondary on background 5.67:1; gold on white 1.84:1 correctly forbidden) |
| `pnpm --filter @yetari/api test:integration` (real PostGIS + Redis)                          | 4/4 passed: PostGIS installed, `ST_Covers` in/out of a Douala test polygon, `ST_DWithin` in metres, `GET /health` 200 with all checks up |
| `node apps/api/dist/main.js` + `curl /health`                                                | 200 `ok`; after stopping Redis 503 `degraded` (`redis: down`); after restarting Redis 200 again                                          |
| `pnpm --filter @yetari/admin build` and `next start`                                         | Build OK; page renders "État du service" (fr) / "Service status" (en), Inter font and navy header confirmed in a headless browser        |
| `expo export --platform android` for customer, rider, driver, partner                        | All 4 bundled OK (customer also for web; screenshot checked in fr and en)                                                                |
| `pnpm dev:apps` (all apps without Docker)                                                    | API :4000, admin :3000, Expo :8081–8084 all answered HTTP 200                                                                            |
| Node 26.14.0: install + `turbo run build lint typecheck test` + integration + Android export | All passed (see runtime.md for the decision)                                                                                             |

### Remaining before the next milestone

- Step 1.2: Rules center and module switches, Country/City/Zone with Cameroon seed, full `packages/money`, Prisma + PostGIS migrations and GeoRepository.
- Confirm the first GitHub Actions run is green.
- The mobile web bundle is 2.4 MB, mostly from importing the icon library's index; switch to per-icon imports before the weak-network work in 2.4.
- Founder inputs that block nothing yet: logo and app icons, final pilot neighbourhoods.

---

## Step 1.2: Rules center, module switches, Country/City/Zone, money, Prisma + PostGIS (2026-12-04)

### Implemented

- **`@yetari/money`** (§4): integer `amountMinor` (bigint) + ISO 4217 currency; add/subtract/sum refuse mixed currencies; `roundHalfUp` (half away from zero); basis-point percentages rounded once per line; included-tax split; exact allocation; `applyCashRounding` returns the rounded total and an explicit adjustment line; DTO conversion and display formatting. README documents the rounding rules.
- **Cameroon seed** (`@yetari/config/countries`, §3): CM with XAF (0 decimals), +237 and its number pattern, Africa/Douala, fr/en, CASH + MTN MoMo + Orange Money. Douala enabled; Yaoundé and Bafoussam present but disabled. VAT 19.25 % stored as a **placeholder, marked unconfirmed** until an accountant confirms it. The seed is idempotent and never overwrites what admins changed.
- **Prisma + PostGIS exactly as §11.1**: Prisma 7 with the `pg` driver adapter. `City.centre` is `geography(Point, 4326)` and `Zone.area` is `geography(MultiPolygon, 4326)`, both `Unsupported(...)` with GIST indexes. The first migration is hand-written SQL: PostGIS extension, partial unique index on active zone slugs, polygon validity check, ISO-format checks, one pending change per rule stream, a trigger that lets only a different person decide a pending rule change (once), and append-only triggers on the audit log. All spatial SQL lives in `GeoRepository` and uses tagged templates only (`zonesCovering` with `ST_Covers`, `operatingZoneAt`, `createZone`, `updateZoneArea`, `listZones`, `distanceMeters`).
- **Rules center** (§16.39, pilot-minimal version plus a little more):
  - A typed registry (`src/rules/registry`) declares every rule: type, default, min/max or options, allowed scopes, permission, whether a second approval is needed, and whether time rules are allowed. 15 groups; 60 modules, 15 feature flags, 4 app maintenance notices and the first core rules (quotes, merchant acceptance, unpaid auto-cancel, dispatch, cash rounding, rider cash limit, OTP and PIN security, phone visibility).
  - Values are resolved by scope, most specific first: zone, city, country, platform, then the registry default. A rule may also have time windows (days + hours in the city time zone, overnight windows supported) that beat the "always" value.
  - Every change is a new version with a required reason, an effective date (now or later) and an audit entry in the same transaction. Rules marked for second approval wait for a **different** person (enforced in the service and in the database). Any earlier version can be restored, which creates a new version. `null` removes an override.
  - Locked protections (§16.39) are listed in `locked-protections.ts` with security floors that the registry ranges cannot go below.
- **Module switches** (§16.29, §16.52): each module's ON / OFF / DRAIN state is a rule, so it has the same scopes, versions, approvals and audit. A module is available only when it is ON and everything it depends on is available (`dependsOn` and "any of" groups). Turning a module off returns the list of modules that become unavailable with it; turning one on while a dependency is off is refused with the missing dependencies. DRAIN accepts no new work and lets work in progress finish.
- **Server-driven switches**: public `GET /v1/config/switches?country=&city=&zone=` (cached 60 s) returns modules, flags and, per app, whether it is available and its maintenance notice. The customer, rider, driver and partner apps read it on start and each time they return to the foreground, and show a maintenance or "unavailable" screen with a retry button. If the switches cannot be loaded (weak network), the app opens normally; the server still refuses new work for a module that is off.
- **Admin screens** (generated from the registry): `/rules` (scope picker, changes waiting for approval with approve/reject, every rule grouped with its value in force and where it comes from), `/rules/[key]` (definition, edit form adapted to the rule type, time windows, version history with restore, audit trail) and `/modules` (state, available/unavailable/draining as icon + text, dependencies, blocked-by, edit with required reason).
- **CI check for business constants** (`pnpm check:constants`, §16.39): fails when code uses a rule key that is not in the registry, or a magic number in business folders without a `// not-a-rule: <why>` comment.

### Simulated or pending

- **Admin access is interim** (replaced by staff sign-in in step 1.3): the admin API is guarded by `ADMIN_DEV_TOKEN` (development only, compared in constant time) plus an actor id typed in the admin header. Real staff sign-in, roles and per-rule permissions arrive in step 1.3; the registry already records the permission each rule needs.
- **Rules center simulator and impact preview** (§16.39) are not built; the pilot scope allows this. Second approval is already enforced for the rules that require it.
- **Zone drawing** in the admin is step 1.4; zones can be created through `GeoRepository` and the tests.
- **VAT rate** is a placeholder until an accountant confirms it.
- The apps use the pilot country (`EXPO_PUBLIC_COUNTRY`, default CM) for switches; city and zone come with addresses in step 1.5. Hiding individual service tiles by module comes with those screens (`moduleAvailable` is ready).
- Docker was again not available here; checks ran against local PostgreSQL 16 + PostGIS and Redis. CI uses the pinned images.

### Commands actually run and results

| Command                                                                                 | Result                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm turbo run typecheck lint test build`                                              | 40/40 tasks passed                                                                                                                                                                                                                                                                   |
| Unit tests                                                                              | api 120, money 35, ui 26, i18n 6, api-client 6, config 4: all passed                                                                                                                                                                                                                 |
| `pnpm test:integration` (real PostGIS + Redis, fresh database per run)                  | 5 files, 143 tests passed: spatial queries, rule resolution by scope and time window, versions, second approval by a different person, rollback, audit, append-only audit log, switch matrix with dependencies and drain, core journeys stay available when optional modules are off |
| `pnpm check:constants`                                                                  | Passed; fails as expected when a fake rule key is added                                                                                                                                                                                                                              |
| `pnpm check:contrast`                                                                   | All passed                                                                                                                                                                                                                                                                           |
| `pnpm db:seed` twice                                                                    | Idempotent; second run changes nothing                                                                                                                                                                                                                                               |
| `prisma migrate diff` (schema vs migrations)                                            | No drift                                                                                                                                                                                                                                                                             |
| Admin `next build` + `next start` against the running API, driven in a headless browser | Edited a country rule (saved and shown as value in force); a second-approval rule waited for approval; the same person was refused; a different person approved and the value took effect; module matrix showed 60 modules; no horizontal page scroll at phone width                 |
| Customer app web export with the customer app switched off in CM with a notice          | Maintenance screen in French with the expected return time; after switching it back on, the normal home screen                                                                                                                                                                       |

### Remaining before the next milestone

- Step 1.3: staff and user sign-in, roles and permissions (replaces the interim admin token), WebSocket auth guards.
- Step 1.4: catalogue and zone drawing in the admin, OpenAPI-generated client (done, see below).
- Founder or accountant inputs: confirm VAT and any cash rounding step; final pilot neighbourhoods.

## Step 1.3: Sign-in, permissions, team access, legal acceptance and languages (2026-12-04)

### Implemented

- **One identity, several roles** (§10.1, §2A.1): `User` (phone in E.164 and/or lower-case e-mail, `preferredLanguage`, status) and `Membership` (role, scope PLATFORM / COUNTRY / CITY, status, end date). Database checks: an account has a phone or an e-mail, phones are E.164, staff memberships have a position, one active grant per position and scope, one pending access change per member.
- **Sign-in protections** (§10.2, §16.20): 6-digit codes from the CSPRNG stored only as keyed HMACs; expiry; single use; attempts per code; resend cooldown; limits per number and per address per hour (all Rules center values within locked floors); requests for the same number are serialised so limits cannot be raced; the same answer whether or not an account exists. Codes by **SMS, WhatsApp or e-mail** through provider interfaces (mock providers in development, refused in production). A **new account** must accept the current terms and privacy policy before it is created; the code is not wasted while asking.
- **Sessions**: opaque tokens (only HMACs stored), access TTL + rotating refresh token; reusing an old refresh token ends the session; every request re-reads the session, account and memberships, so suspension, removal, end dates and "sign out everywhere" apply on the next call. Staff sessions keep an absolute end so two-step verification repeats.
- **PIN on a trusted device** (§16.20): 4–6 digits, trivial PINs refused, scrypt hash, lockout after wrong tries (rules), only on a device trusted earlier (device secret stored hashed); setting a PIN needs a fresh code (step-up).
- **Staff**: mandatory two-step verification with an authenticator app (RFC 6238 TOTP, secret encrypted with AES-256-GCM, a code cannot be reused). Staff permissions exist only in an admin session that passed two-step verification.
- **Server-side permissions everywhere** (§2A.2): a global guard; `@RequirePermission` on every admin controller plus record-scope checks (`FORBIDDEN` vs `OUT_OF_SCOPE`); a country grant covers its cities, a city grant never covers the whole country. Rules and switches now use catalogue permissions (approving needs `.APPROVE`). **WebSocket** (`/live`): the token is checked at connection and on every subscription; channels follow the same rules; revoked sessions are disconnected at once.
- **Team access** (§16.25): permission catalogue (35 modules × VIEW/EDIT/APPROVE/EXPORT plus personal data, ID documents and phone numbers), 13 ready-made positions (Owner holds `*`), custom roles with money limits, scopes, end dates. Nobody can grant more than they hold or outside their scope; sensitive positions need an Owner and, when there are two Owners, the other Owner's confirmation (separation of duties); the last Owner cannot be suspended, removed or demoted; suspension and removal end every session on every device; ended access expires on time (checked on every request, swept every minute); monthly access review lists unused access. Invitations: link → code to the invited phone or e-mail → authenticator set-up (QR code) → staff confidentiality terms → access. First Owner: `pnpm --filter @yetari/api build && pnpm --filter @yetari/api staff:bootstrap-owner -- --name "…" --phone "+237…"`.
- **Legal texts** (§16.13): versioned TERMS, PRIVACY and STAFF_CONFIDENTIALITY; acceptances are append-only (database trigger); publishing a new version makes every app ask for acceptance (`403 LEGAL_ACCEPTANCE_REQUIRED` until accepted). The seeded texts are **drafts** for a lawyer to replace.
- **Audit**: every privileged action (rules, switches, invitations, access changes, suspensions, roles, legal publishing) writes `AdminAuditLog` in the same transaction.
- **Languages** (§12.5, §12.8): languages are data (`languages.json`); fr (default) and en ready; pt and es prepared (empty, cannot be enabled until 100 % and reviewed). Fallback: chosen language → country default → French, never a raw key; missing keys are reported. CI check `pnpm check:i18n` (100 % for ready languages). API errors carry stable codes that every app translates.
- **Admin dashboard**: sign-in (code by SMS, WhatsApp or e-mail, then authenticator), tokens in httpOnly cookies refreshed by the Next.js proxy, invitation page, Team (members, invitations, Owner confirmations, member profile with change access / suspend / reactivate / remove, positions and custom roles, access review), "Mes paramètres" (language applied at once and saved on the server, devices, sign out everywhere, accepted texts), new-terms page. Menus show only what the person may open. The temporary `ADMIN_DEV_TOKEN` access is gone.
- **Mobile apps (customer, rider, driver, partner)**: language picker at first launch; sign-in / sign-up by code with WhatsApp fallback and terms acceptance; new-terms screen; Settings (language applied at once and saved on the server, devices, sign out everywhere, PIN with fresh code, accepted texts, sign out); PIN sign-in on a trusted phone; tokens in secure storage.

### Simulated or pending

- **SMS, WhatsApp and e-mail are mock providers** (messages kept in memory; `GET /v1/dev/outbox` in development only). Real providers are chosen later; production refuses `mock`.
- **Legal texts are drafts** marked for lawyer review.
- Rider, driver and partner apps sign people in, but a new account gets only the customer role; partner roles come with onboarding (steps 1.6–1.7).
- Staff sign-in in the admin uses Cameroon numbers (or e-mail); other countries' numbers come with expansion.
- Behind a load balancer, set `TRUST_PROXY_HOPS` to the number of proxies in front of the API **including the admin server**, so per-address code limits apply to the visitor.
- Docker was not available here; checks ran against local PostgreSQL 16 + PostGIS and Redis. The mobile flow was checked on the customer web build; Android builds are checked with EAS in a later step.

### Commands actually run and results

| Command                                                          | Result                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`, `pnpm lint`                                    | 17/17 tasks passed each                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pnpm test` (unit)                                               | api 148, money 35, ui 26, api-client 11, i18n 10, config 6: all passed                                                                                                                                                                                                                                                                                                                                                             |
| `pnpm test:integration` (real PostGIS + Redis, fresh database)   | 9 files, 187 tests passed, including sign-in (24), team access (9), permissions (7) and live updates (4)                                                                                                                                                                                                                                                                                                                           |
| `pnpm check:constants`, `pnpm check:i18n`                        | Passed (i18n: 334 keys, fr and en 100 %, pt and es prepared)                                                                                                                                                                                                                                                                                                                                                                       |
| Admin `next build` + `next start` with the API, headless browser | Signed-out visit sent to sign-in; wrong code refused in French; Owner signed in with code + authenticator; invited a dispatcher; the invitee received the link, set up the authenticator from the QR code, accepted the terms and saw only the menus allowed; opening Team directly was refused; suspending them signed them out at once; language switched to English at once; roles and access review pages; sign out everywhere |
| Customer app web export, headless browser                        | Language picker at first launch; sign-up asked for the terms before creating the account; language changed to French in Settings and saved on the server; PIN set; signed out and back in with the PIN; session kept after reload; sign out everywhere                                                                                                                                                                             |

### Remaining before the next milestone

- Step 1.4: catalogue and zone drawing in the admin, OpenAPI-generated client (done, see below).
- Founder inputs: real SMS / WhatsApp / e-mail providers; lawyer-approved terms, privacy policy and staff confidentiality texts; who the first Owner is (run the bootstrap command once in each environment).

## Step 1.4: Basic catalogue, addresses, quotes and idempotent orders (2026-12-04)

### Implemented

- **Catalogue** (§16.15, §16.16): merchants (status changes audited), stores with a PostGIS pin checked against the city's operating zones, weekly opening hours and dated exceptions (opening-hours tests cover overnight hours and closures), products with options and stock. Partial updates keep every field the request leaves out.
- **Addresses** (§2, §16.23): GPS pin + landmark + quartier (+ optional photo/voice note reference), saved addresses, zone lookup at save time and an address check endpoint; an address outside every operating zone is refused with a clear message.
- **Pricing center engine** (§16.38): a registry of every price type (delivery fees, distance bands, service fee, commission, small-order fee, VAT, etc.) with scopes PLATFORM / COUNTRY / CITY / ZONE / merchant levels, versions, effective dates and time windows, never retroactive, approval above a change threshold or always for sensitive prices, second approver required, rollback, audit, and a simulator that shows before / after for a sample order. No price is hard-coded (`check:constants`).
- **Neighbourhood price grid** (ZONE_TO_ZONE matrix per city and service): versions, approvals, rollback (no approval needed for a rollback to an approved version), CSV export and import with a line-by-line preview.
- **Maps** (§11): `MapsProvider` with routing and a straight-line fallback when routing fails; zones edited, archived, imported and exported as GeoJSON through `GeoRepository` (tagged templates only).
- **Quotes** (§16.7, §2A.4): calculated only on the backend, with every line, its price version and its source recorded; expiry; one quote → one order.
- **Idempotent orders** (§2A.8, §6): `Idempotency-Key` required; the same key and body return the same order; a different body with the same key is refused; parallel retries of the same request return the same order instead of an error. Immutable snapshots of items, prices, merchant and addresses (§2A.6).
- **Order state machines** (§5, §2A.3): fulfilment, payment, assignment and prescription statuses in separate tables of allowed transitions, with actors and guards, every change audited. `docs/state-machines.md` is generated from those tables, and a test fails if it is out of date.
- **API contracts**: zod schemas for every request and response; `GET /v1/openapi.json` (OpenAPI 3.1); `packages/api-client` generates typed TypeScript from it (`pnpm gen:api`) with a small fetch client that adds the token, a timeout and idempotency keys. CI runs `pnpm check:openapi` so the committed document never drifts from the code.
- **Messages**: every new error code and quote line in French and English, with a test that fails when a code has no message.
- **Admin dashboard**: Pricing center (every price at the chosen place with its source, pending approvals, detail page with change form, simulator, versions and audit), neighbourhood grid page (edit, approve, rollback, CSV import/export), and Zones (map with click-to-draw, edit, archive, GeoJSON import/export).

### Simulated or pending

- **Maps provider is the mock** (straight-line distances); an OSRM server can be configured but none was used here. Admin map tiles default to OpenStreetMap (`NEXT_PUBLIC_MAP_TILE_URL` sets a hosted provider); tiles could not load in this sandbox, so the drawing was checked without the background map.
- **Payment is a simulated status change only**; the mobile money aggregator comes with the payments step.
- **Pickup and delivery codes** and rider dispatch come in step 1.7; until then the readiness count of online riders is always 0.
- Sign-in routes appear in the OpenAPI document with untyped bodies (their contracts are not zod schemas yet).
- **VAT rate and default prices are proposals** for the founder to confirm in the Pricing center.
- Docker was not available here; checks ran against local PostgreSQL 16 + PostGIS and Redis.

### Commands actually run and results

| Command                                                                                | Result                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`, `pnpm lint`                                                          | 18/18 tasks passed each                                                                                                                                                                                                                                                                                                                                     |
| `pnpm test` (unit)                                                                     | api 187, money 35, ui 26, api-client 12, i18n 10, config 6: all passed                                                                                                                                                                                                                                                                                      |
| `pnpm test:integration` (real PostGIS + Redis, fresh database)                         | 11 files, 217 tests passed, including the order flow and pricing (11)                                                                                                                                                                                                                                                                                       |
| `pnpm check:constants`, `pnpm check:i18n`, `pnpm check:contrast`, `pnpm check:openapi` | Passed (i18n: 510 keys, fr and en 100 %)                                                                                                                                                                                                                                                                                                                    |
| `pnpm build`                                                                           | 7/7 tasks passed                                                                                                                                                                                                                                                                                                                                            |
| Admin `next build` + `next start` with the API, headless browser                       | Drew an operating zone and two neighbourhoods; Pricing list (14 prices) with sources; changed a price; simulator showed +500 XAF; a change needing approval stayed pending, self-approval was refused and a second Owner approved it; saved the neighbourhood grid; CSV preview showed a line error; CSV export; no overflow at phone width; no page errors |

### Remaining before the next milestone

- Step 1.5: stores and catalogue for all merchant types (done, see below).
- Founder inputs: confirm the VAT rate and every default price; final list of pilot neighbourhoods drawn on the map; choose a hosted map tile provider and a routing server (OSRM or a paid provider).

## Step 1.5: Stores and catalogue for all merchant types (2026-12-05)

### Implemented

- **Merchants and stores** (§16.15): a merchant (restaurant, grocery, shop/boutique, pharmacy) owns one or more stores; store categories follow the merchant type; merchant terms must be accepted before the catalogue opens. Store page data: logo, cover, French and English descriptions and return policy, return window, minimum order, hide out-of-stock items, landmark, weekly hours, verified badge (set by admin).
- **Staff permissions per store** (§16.25, §2A.1–2): owners add, change and remove staff with per-store permissions (catalogue, prices, stock, orders, staff); every partner route checks the permission on the server.
- **Products** for every merchant type: draft / active / archived, brand, category, item class, duplicate, delete (archive when already ordered). Drafts and archived products never reach customers.
- **Photos** (§16.15): up to 8 per product plus store logo and cover; the real file type is checked, EXIF/GPS removed, WebP sizes made; each photo waits for moderation (admin approves or rejects with a reason). Maximum size from the Rules center (`catalogue.photoMaxBytes`).
- **Variants**: options, SKU (unique per store), barcode, price, photo, stock tracking on/off, low-stock threshold, archive. Sale prices with start and end; a price-history log; the "before" price shown on a sale must have been charged for `catalogue.saleReferenceMinDays`.
- **Stock** (§2A.7): per variant, with an append-only movement log (received, count, adjusted, returned, reserved, released, sold). Reservation and release are atomic in SQL: two customers can never take the last unit; cancelling releases it. Low-stock alerts per store.
- **Prohibited and restricted items**: lists from the Rules center; prohibited items are refused, restricted and age-restricted items wait for admin approval before going live. Customers and staff can report a product; admin reviews reports.
- **Missing item** (§2A.5, §16.15): the store marks an item missing and may propose a substitute; the customer accepts or refuses, or the pre-chosen default (remove or substitute) applies after `orders.missingItemResponseTimeout`. Order lines stay immutable (only their status can change from active to removed or substituted, enforced by a database trigger), and the order total never changes: the difference is recorded as an adjustment and the API returns `amountDue`. Order lines keep a fixed position (cart order, then substitutes).
- **YETARI Partner web portal** (inside the admin app, own sign-in and cookies): home with the partner's stores, legal terms, product list with search and quick price/stock changes, product page (details, photos, variants, sale prices, stock and its history), new product, store page settings and hours, staff, CSV/Excel import with a line-by-line preview then apply, CSV/Excel export, bulk price changes (percentage or fixed amount, preview first, half-up rounding).
- **Admin catalogue page**: photo and product moderation, reports, verified badge, categories.
- **YETARI Partner app**: list of the partner's stores, quick stock and price list per store (receive stock, set the counted quantity, mark in/out of stock, change a price), barcode scanning that opens the matching item.
- **i18n**: about 250 new French and English messages (782 keys in total, fr and en 100 %).

### Simulated or pending

- **S3 storage** is written (Signature V4, no SDK) but was not tested against a real bucket; tests and the browser check used local storage.
- **Payment side of changes**: when a substitute costs more or less, the difference is recorded on the order (`adjustmentsMinor`, `amountDue`); charging or refunding it comes with the payments step. Delivery fees are not recomputed after a change.
- **Stock reservation after an online payment**: if the stock is gone when a delayed payment succeeds, the reconciliation and refund path comes with step 2.1.
- The customer-side product list is filtered in memory after the database query (fine for pilot catalogue sizes, to be moved into SQL later).
- The **admin catalogue page** was type-checked and built but not opened in a browser (staff sign-in needs MFA in the headless check).
- The **barcode scanner** in the Partner app was type-checked and linted but not tried on a phone; it needs a device or an EAS build.
- The local development database needs `pnpm --filter @yetari/api db:reset` to pick up this step's migration (a reset needs the owner's consent, so it was not run here). The migration was applied to fresh databases and checked against `schema.prisma` with `prisma migrate diff` (no difference).
- Docker was not available here; checks ran against local PostgreSQL 16 + PostGIS and Redis.

### Commands actually run and results

| Command                                                                                | Result                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`, `pnpm lint`                                                          | 18/18 tasks passed each                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm test` (unit)                                                                     | api 206, money 35, ui 26, api-client 12, i18n 10, config 6: all passed                                                                                                                                                                                                                                                                                                  |
| `pnpm test:integration` (real PostGIS + Redis, fresh database)                         | 12 files, 233 tests passed (3 runs in a row), including 16 catalogue and stock tests: last-unit race, 6 parallel orders on 3 units, release on cancel, low-stock alerts, sale prices and history, prohibited and restricted items, reports, photos (WebP, no EXIF), staff permissions, substitute with an unchanged total, timeout default, import, bulk price rounding |
| `pnpm check:constants`, `pnpm check:i18n`, `pnpm check:contrast`, `pnpm check:openapi` | Passed (i18n: 782 keys)                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm build`                                                                           | 7/7 tasks passed                                                                                                                                                                                                                                                                                                                                                        |
| `prisma migrate deploy` + `prisma migrate diff --exit-code` on a new database          | All migrations applied; no difference with the schema                                                                                                                                                                                                                                                                                                                   |
| Admin `next build` + `next start` with the API, headless browser (partner portal)      | Signed in, accepted terms, created a product, added a variant, uploaded a photo, moved stock, imported a file with errors then a corrected one, bulk price preview, store settings, staff, export: no page errors                                                                                                                                                       |

### Remaining before the next milestone

- Step 1.6: minimal working interfaces for the delivery products (`BUILD_PLAN.md`).
- Founder inputs: the prohibited and restricted item lists, the minimum days for a sale "before" price, the missing-item response time, and the maximum photo size (all in the Rules center, defaults proposed).
- Try the barcode scanner on an Android phone and connect a real S3-compatible bucket before the pilot.

## Step 1.6: Minimal working interfaces for the delivery products (2026-12-08)

### Implemented

- **API for the delivery flow**: handover codes (§10.3: the customer's own code, never returned to riders or merchants; checked at the door or the counter, wrong codes refused with 409), rider availability, batched positions with their own timestamps (§12.3), offers with expiry, accept and reject, pickup, deliver, failure with reason, cash collected, optional proof photo kept in private storage (§16.9), manual dispatch and release with a reason and audit (§9), live orders and riders with their last position time and staleness (§12.1), tracking, search (accent-insensitive, fr/en), favourites, reorder at today's prices, parcel options from the Rules center (§16.44), push device registration.
- **Shared client layer**: a live client (Socket.IO) that renews subscriptions after a reconnect and makes every screen reload once (resync with versions, §12); a screen kit following §2B (navy header, one gold primary action, labelled tab bar, status as icon plus text); drafts kept on the phone; pagination; error and empty states.
- **Settings in every product** (§2C): profile name, phone and email, language, notifications (essential messages always on, marketing consent switch), data saver (customer), new-order sound test (partner), location permission (rider), about.
- **Customer app**: delivery address with GPS pin, landmark and zone check; home by category with filters and paginated stores; store page; product page with photo gallery, variant picker and options; cart for one store (§2A.13); quote from the server with the full breakdown; order with an idempotency key kept in the draft (§2A.8); tracking with steps, rider first name and last position time, the delivery code, change requests (accept or refuse a substitute), proof photo, cancel; parcel request (contents category, value, size, fragile, insured); search; favourites; reorder.
- **YETARI Partner app**: orders board per store with a chime for new orders, store status (open, busy with 10/20/30 extra minutes, paused, closed); order screen with accept and prep time, reject with reason, ready, missing item with a substitute search, pickup code at the counter, cash received for pickup, age check.
- **Rider app**: online/offline, positions sent while online (queued when offline), offers with a countdown, job screen with navigation and call buttons for each stop, pickup, delivery code entry, optional proof photo (shrunk before upload), cash, failure with reason.
- **Admin**: live orders by city (active, all, needs a rider) with manual dispatch and release with a reason, riders with their last GPS time, staleness and a lazily loaded map, merchants list. Pages refresh on a timer.
- **Weak network (§12)**: drafts and session recovery, pagination, lazy map, image compression, resync with versions, data saver.
- **i18n**: about 400 new French and English messages (1,197 keys, fr and en 100 %). A new usage check (`packages/i18n/scripts/check-usage.mjs`, part of `pnpm check:i18n` in CI) fails when an app or the API uses a key or an error code that has no French message.

### Simulated or pending

- **Payments** are simulated: a development-only endpoint (`POST /v1/dev/orders/:id/pay`, refused unless `APP_ENV=development`) marks the caller's own order paid. The real aggregator comes with the payments step.
- **Push notifications**: the server side and the device registration endpoint exist, but the apps do not register an Expo push token yet.
- **Background location** for riders comes with step 1.7; positions are sent only while the app is open.
- **Per-type notification preferences** and **account deletion** are not in Settings yet.
- **Maps in the mobile apps**: riders open navigation in the phone's map app; there is no in-app map. The customer sees the rider's last position time, not a map.
- **Calling**: rider to customer and to the store uses the phone dialer; there is no masked calling.
- **Admin live view** refreshes every 30 seconds instead of listening to the live channel.
- The mobile apps were checked in a browser (Expo web export), not on Android phones. The chime, camera and GPS need a device or an EAS build.
- Docker was not available here; checks ran against local PostgreSQL 16 + PostGIS and Redis.

### Commands actually run and results

| Command                                                                                                                          | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`, `pnpm lint`                                                                                                    | 18/18 tasks passed each                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm test` (unit)                                                                                                               | api 211, money 35, ui 26, api-client 12, i18n 10, config 6: all passed                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `pnpm test:integration` (real PostGIS + Redis, fresh database)                                                                   | 13 files, 245 tests passed, including the delivery tests: handover codes, offers and races, manual dispatch, positions, tracking, search, favourites, reorder, proof photo access, dev payment refused outside the caller's own order, parcel options                                                                                                                                                                                                                                                   |
| `pnpm check:constants`, `pnpm check:i18n`, `pnpm check:contrast`                                                                 | Passed (i18n: 1,197 keys, usage check passed)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Browser run: API with seeded data, Expo web exports of the customer, partner and rider apps, admin `next dev`, headless Chromium | Full journey passed: customer sets the address by GPS, browses, picks a variant, sees the quote and orders; payment simulated; delivery code shown; partner accepts with a prep time; rider goes online; admin dispatches with a reason; rider receives the offer live and accepts; partner marks it ready; rider picks up; a wrong code is refused (409) and the right code delivers; the customer sees "Livrée", the rider's name and position time, and "Commander à nouveau". No other page errors. |

### Remaining before the next milestone

- Step 1.7 (`BUILD_PLAN.md`), including background location for riders.
- Push token registration in the apps, per-type notification preferences and account deletion in Settings.
- Try the three mobile apps on low-end Android phones (chime, camera, GPS, offline queue).
