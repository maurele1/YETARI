# YETARI

Multi-service delivery, shopping and rides platform, Cameroon first (pilot: Douala).

- **Read first:** [CLAUDE.md](CLAUDE.md) (core rules), [BUILD_PLAN.md](BUILD_PLAN.md) (steps), [docs/spec/](docs/spec/) (detailed sections).
- **Runtime, versions and commands:** [docs/runtime.md](docs/runtime.md)
- **Progress:** [docs/phase-reports/](docs/phase-reports/)

## Layout

```
apps/      api (NestJS) · admin (Next.js: admin + partner web portal)
           customer · rider · driver · partner (Expo)
packages/  ui (YETARI design system) · i18n · config · money · shared-types · api-client · partner-core
infra/     docker-compose.yml (PostgreSQL 16 + PostGIS, Redis)
config/env per-environment templates (development, staging, production)
```

## Quick start

```bash
corepack enable && nvm use
cp .env.example .env
pnpm install
pnpm dev
```
