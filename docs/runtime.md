# Runtime and pinned versions (CLAUDE.md §11)

All dependency versions are **exact** (`.npmrc` has `save-exact=true`) and the lockfile `pnpm-lock.yaml` is committed. CI installs with `--frozen-lockfile`.

## Runtime

| Item       | Version              | Where pinned                                                     |
| ---------- | -------------------- | ---------------------------------------------------------------- |
| Node.js    | **24.23.0** (24 LTS) | `.nvmrc`, `engines.node` (`>=24.11.0 <25`), `engine-strict=true` |
| pnpm       | 10.34.9              | `packageManager` in root `package.json` (use Corepack)           |
| Turborepo  | 2.11.13              | root `devDependencies`                                           |
| TypeScript | 6.0.3 (strict)       | root + Expo SDK 58 expects `~6.0.3`                              |

## Frameworks

| Package                                                          | Version                             | Used by                                       |
| ---------------------------------------------------------------- | ----------------------------------- | --------------------------------------------- |
| NestJS (`@nestjs/core`, `common`, `platform-express`, `testing`) | 12.6.3                              | apps/api                                      |
| Nest CLI                                                         | 12.0.15                             | apps/api                                      |
| Expo SDK                                                         | 58.1.1                              | apps/customer, rider, driver, partner         |
| Expo Router                                                      | 58.0.34                             | mobile apps                                   |
| React Native                                                     | 0.88.1                              | mobile apps (version required by Expo SDK 58) |
| React / React DOM                                                | 19.3.0                              | mobile apps + admin                           |
| Next.js                                                          | 16.5.0                              | apps/admin (admin + partner web portal)       |
| Tailwind CSS                                                     | 4.3.5                               | apps/admin                                    |
| Prisma (`prisma`, `@prisma/client`, `@prisma/adapter-pg`)        | 7.10.1                              | apps/api (§11.1)                              |
| PostgreSQL + PostGIS                                             | 16 + 3.5 (`postgis/postgis:16-3.5`) | infra/docker-compose.yml, CI                  |
| Redis                                                            | 7.4 (`redis:7.4-alpine`)            | infra/docker-compose.yml, CI                  |

Mobile native modules follow Expo SDK 58's `bundledNativeModules.json` exactly (expo-font 58.0.12, expo-localization 58.0.5, react-native-screens 4.30.1, react-native-safe-area-context 5.11.1, react-native-svg 15.16.0, react-native-web 0.21.4…).

## Dependencies added in step 1.1 and why (CLAUDE.md §19)

| Dependency                                | Why                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pg`                                      | Health check against PostgreSQL/PostGIS until Prisma lands in 1.2.                                          |
| `ioredis`                                 | Redis client; BullMQ (queues) uses it, and /health pings Redis.                                             |
| `zod`                                     | Validates environment variables at startup so a misconfigured environment refuses to start.                 |
| `vitest`, `unplugin-swc`, `@swc/core`     | Test runner; SWC keeps NestJS decorator metadata in tests.                                                  |
| `supertest`                               | HTTP assertions against the real Nest app in integration tests.                                             |
| `lucide-react-native`, `lucide-react`     | One icon library (§2B.2) for mobile and web, same icon names.                                               |
| `@expo-google-fonts/inter`                | Inter `.ttf` files bundled inside the mobile apps (no runtime download).                                    |
| `@fontsource-variable/inter`              | Self-hosted Inter for the web admin (latin + latin-ext incl. French accents).                               |
| `tsx`                                     | Runs the contrast-check script in CI.                                                                       |
| `eslint`, `typescript-eslint`, `prettier` | Lint and format. ESLint 9 (maintenance line) is used because the Next.js ESLint ecosystem still targets it. |

## Dependencies added in step 1.2 and why (CLAUDE.md §19)

| Dependency                                 | Why                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prisma`, `@prisma/client` 7.10.1          | ORM required by §11. Uses the `prisma-client` generator (output in `apps/api/src/generated/prisma`, not committed) and `prisma.config.ts`.                    |
| `@prisma/adapter-pg` 7.10.1                | Prisma 7 connects through a driver adapter; this one reuses the `pg` driver already installed in 1.1.                                                         |
| `typescript` in apps/api (already in root) | The business-constant check (`pnpm check:constants`) parses the API source with the TypeScript compiler API to find unregistered rule keys and magic numbers. |

`pnpm-workspace.yaml` allows the build scripts of `prisma` and `@prisma/engines` (`onlyBuiltDependencies`), which download the schema engine.

## Dependencies added in step 1.3 and why (CLAUDE.md §19)

| Dependency                                                                         | Why                                                                                                                                      |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `zod` 4.6.7 (api)                                                                  | Validates every request body; failures become `400 VALIDATION` with field names only (never values).                                     |
| `@nestjs/websockets`, `@nestjs/platform-socket.io` 12.6.3, `socket.io` 4.8.4 (api) | Live updates (§11 "REST + Socket.IO"): every connection and every subscription is authorised on the server.                              |
| `socket.io-client` 4.8.4 (api, dev only)                                           | Integration tests for WebSocket authorisation.                                                                                           |
| `qrcode` 1.5.4, `@types/qrcode` 1.5.6 (admin)                                      | QR code shown once when a staff member sets up the authenticator app; generated on the server from our own `otpauth://` link.            |
| `expo-secure-store` 58.0.3 (4 mobile apps)                                         | Keeps the session tokens and the trusted-device secret in the Android Keystore / iOS Keychain. The web build uses the browser's storage. |
| `@yetari/api-client`, `@yetari/i18n` in `@yetari/ui`                               | Shared sign-in, language and settings screens for the four apps.                                                                         |

No new crypto library: OTP, TOTP (RFC 6238), scrypt PIN hashing and AES-256-GCM use `node:crypto`.

## Dependencies added in step 1.4 and why (CLAUDE.md §19)

| Dependency                                                     | Why                                                                                                                                                                                                                  |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yetari/money` in apps/api                                    | Integer minor-unit arithmetic and rounding (§4) for the fee calculator.                                                                                                                                              |
| `openapi-typescript` 7.13.0 (api-client, dev only)             | Generates `packages/api-client/src/schema.gen.ts` from the OpenAPI document (§16.51). It declares a TypeScript 5 peer; generation was run and checked with our TypeScript 6.0.3 (pnpm prints a peer warning only).   |
| `openapi-fetch` 0.17.0 (api-client)                            | Small typed `fetch` wrapper (about 6 kB) over the generated types: paths, bodies and responses checked at compile time.                                                                                              |
| `leaflet` 1.9.4, `@types/leaflet` 1.9.22 (admin, browser only) | Map for the admin zone tools (§16.22): display zones and draw polygons by clicking. No drawing plugin; the click-to-draw tool is our own code. `@types/leaflet` 1.9.23 was under two weeks old, so 1.9.22 is pinned. |

No new server dependency for routing: the OSRM provider uses `fetch`. Map tiles in the admin default to OpenStreetMap (attribution shown); set `NEXT_PUBLIC_MAP_TILE_URL` to use a hosted tile provider in production.

## Dependencies added in step 1.5 and why (CLAUDE.md §19)

| Dependency                          | Why                                                                                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sharp` 0.35.5 (api)                | Product and store photos (§16.15, §2): checks the real image type, removes EXIF (including GPS), and writes small WebP sizes (thumb, medium, large) for low-end phones and weak data. Prebuilt binaries, no system libraries needed. |
| `exceljs` 4.4.0 (api)               | Excel (.xlsx) import and export of a store catalogue for the partner web portal. CSV uses our own small parser, so no CSV library.                                                                                                   |
| `expo-camera` 58.0.14 (partner app) | Barcode scanning in the YETARI Partner app (matches Expo SDK 58). Only the camera permission is requested; the microphone is not.                                                                                                    |

No S3 SDK: uploads to an S3-compatible public bucket are signed with our own AWS Signature V4 code (`apps/api/src/media/sigv4.ts`, `node:crypto` + `fetch`).

New settings in `.env.example`: `MEDIA_STORAGE` (`local` in development only, `s3` elsewhere), `MEDIA_LOCAL_DIR`, `MEDIA_PUBLIC_URL`, `S3_*` for the public bucket, and `PORTAL_TIME_ZONE` (admin app, default `Africa/Douala`) for sale times typed in the partner portal.

## Dependencies added in step 1.6 and why (CLAUDE.md §19)

| Dependency                                                                   | Why                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `socket.io-client` 4.8.4 (api-client)                                        | Live updates in every app (order changes, new offers, rider jobs) over the existing Socket.IO gateway. Subscriptions are renewed after a reconnect, and every screen reloads once to resync (§12).       |
| `@react-native-async-storage/async-storage` 3.1.1 (customer, partner, rider) | Drafts (cart, address, parcel form, the order attempt's idempotency key) and session recovery survive an app restart or a lost connection (§12).                                                         |
| `expo-location` 58.0.22 (customer, rider)                                    | Customer: "use my position" for the address pin. Rider: positions while online, batched and sent when the network allows (§12.3). Foreground only in this step; background tracking comes with step 1.7. |
| `expo-image-picker` 58.0.10 (rider)                                          | Optional proof-of-delivery photo (§16.9) from the camera.                                                                                                                                                |
| `expo-image-manipulator` 58.0.16 (rider)                                     | Shrinks the proof photo to 1024 px JPEG before upload, for weak data; the server re-encodes it to WebP without EXIF.                                                                                     |
| `expo-audio` 58.0.12 and `expo-asset` 58.0.21 (partner)                      | The new-order chime on the orders board (a short WAV in `assets/sounds`), with a test button in Settings.                                                                                                |

All match Expo SDK 58. The admin rider map loads Leaflet lazily (already a dependency from step 1.4), only when the map is opened.

Interface constants marked `// not-a-rule:` (display and battery choices, not business rules): board refresh every 15 s (partner) and 30 s (admin, live orders and riders), prep-time stepper of 5 min, "busy" choices of 10/20/30 extra minutes, rider location sampling floor of 15 s and 25 m, queue of at most 500 positions (the API batch limit), proof photo width 1024 px and quality 0.6. Offer expiry, location freshness, code lengths and all timers come from the Rules center.

New settings in `.env.example`: `S3_PRIVATE_BUCKET` (private bucket for proof photos when `MEDIA_STORAGE=s3`) and `PRIVATE_FILES_LOCAL_DIR` (local folder in development).

### Generated files

- `pnpm gen:api` rewrites `packages/api-client/openapi.json` and `src/schema.gen.ts`; CI runs `pnpm check:openapi` and fails when they are out of date.
- `pnpm --filter @yetari/api docs:states` rewrites `docs/state-machines.md`; a unit test fails when it is out of date.

## Dependencies added in step 1.7 and why (CLAUDE.md §19)

| Dependency                          | Why                                                                                                                                                                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bullmq` 6.7.8 (api)                | The `dispatch` queue named in CLAUDE.md §11: offer expiry at the exact time, the next dispatch round, and the retry after "no rider found". Jobs survive an API restart in Redis (uses the existing `ioredis`). A periodic sweep catches anything missed. |
| `expo-task-manager` 58.0.14 (rider) | Background location while the rider is online (§12.3), with the visible Android notification that the OS requires. If the rider does not allow "all the time", positions are sent only while the app is open, and the home screen says so.                |

`expo-task-manager` matches Expo SDK 58. **No map SDK was added.** The rider and customer apps draw a small map from plain map tile images (`TileMap` in `@yetari/ui/native`), with markers, the zone outline when only a zone was given, and a guide line. It works the same on Android and the web, and needs no API key. The tile server comes from `EXPO_PUBLIC_MAP_TILE_URL` (OpenStreetMap by default, for development only: the provider for the pilot is still to be chosen, §16.22). Turn-by-turn navigation stays in Google Maps or Waze.

Interface constants marked `// not-a-rule:`: map tile size, zoom range, padding and marker size; the customer's live location sampling (every 10 s or 15 m); the customer's screen refreshes the rider's position every 20 s. All dispatch values (automatic on/off, radius step, lead time, retry interval, comparable window, quality weights, new-partner threshold, quality window, fairness, arrival radius) are new Rules center entries.

New settings in `.env.example`: `CALL_PROVIDER` (`direct`: the server gives the real number during the active window and logs it; a masked-calling provider plugs in behind the `CallProvider` interface), `QUEUE_PREFIX` (Redis key prefix for queues), `JOBS_WORKER` (`off` on API instances that must not run queue jobs), `DISPATCH_SWEEP_SECONDS` (safety sweep interval; 0 turns it off, as in tests).

## Step 1.7b: no new dependencies

Cancellations, refunds, the minimal ledger, exceptions and vehicle capacity use what is already installed (Prisma, BullMQ, zod). New setting in `.env.example`: `EXCEPTIONS_SWEEP_SECONDS` (safety sweep for exception timers and the unpaid / silent rider / stuck order watchdogs; 0 turns it off, as in tests, where the tests call the sweep themselves).

## Node 26 LTS evaluation (step 1.1)

Node 26.14.0 (LTS "Lithium", released 2026-11-30) was tested on a copy of this repo:

- `pnpm install --frozen-lockfile --force`: OK
- `turbo run build lint typecheck test` (38 tasks): all passed
- API integration tests against real PostGIS + Redis: 4/4 passed
- `expo export --platform android` (customer app): OK
- Every pinned package's `engines` field accepts Node 26 (Expo SDK 58 declares `^22.13 || ^24.3 || ^26.0`).

**Decision: stay on Node 24 for now.** Everything installed today passes on Node 26, but Prisma, BullMQ and Sentry (added in steps 1.2–2.x) are not installed yet, and the hosting runtime and EAS Build images must also offer Node 26. CI runs an informational Node 26 job on every change; switch at the end of Phase 1 if it is still green with the full dependency set.

## Local commands

```bash
corepack enable                 # once, gives the pinned pnpm
nvm use                         # Node 24 from .nvmrc
cp .env.example .env
pnpm install
pnpm dev                        # starts Docker (PostGIS + Redis), then API, admin and the 4 Expo dev servers
```

| Service             | URL                                   |
| ------------------- | ------------------------------------- |
| API                 | http://localhost:4000 (`GET /health`) |
| Admin + partner web | http://localhost:3000                 |
| Customer app (Expo) | port 8081                             |
| Rider app           | port 8082                             |
| Driver app          | port 8083                             |
| Partner app         | port 8084                             |

Other commands: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration` (needs PostGIS + Redis running), `pnpm check:contrast`, `pnpm build`, `pnpm infra:down`.
