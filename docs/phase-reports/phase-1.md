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

- **Admin access is interim**: the admin API is guarded by `ADMIN_DEV_TOKEN` (development only, compared in constant time) plus an actor id typed in the admin header. Real staff sign-in, roles and per-rule permissions arrive in step 1.3; the registry already records the permission each rule needs.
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
- Step 1.4: catalogue and zone drawing in the admin, OpenAPI-generated client.
- Founder or accountant inputs: confirm VAT and any cash rounding step; final pilot neighbourhoods.
