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
