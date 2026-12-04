# Environments (§16.12)

| Environment | Purpose                 | Database                                       | Payments                 |
| ----------- | ----------------------- | ---------------------------------------------- | ------------------------ |
| development | local machines (`.env`) | local Docker PostGIS                           | provider sandbox / mocks |
| staging     | pre-release testing     | separate managed PostGIS                       | provider sandbox         |
| production  | live                    | separate managed PostGIS, daily backups + PITR | provider production      |

- The `.env.<environment>.example` files here are templates with placeholders only.
- Real values are stored in the hosting provider's secret manager per environment and injected at deploy time; they are never committed.
- `APP_ENV` selects the environment. The API refuses to start if its variables fail validation (`packages/config/src/env.ts`), and refuses `APP_ENV=production` without `NODE_ENV=production`.
