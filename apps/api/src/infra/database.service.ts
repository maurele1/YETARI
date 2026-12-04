import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import type { ServerEnv } from '@yetari/config';
import { SERVER_ENV } from './tokens';

/**
 * Low-level PostgreSQL pool used for health checks only. Prisma + the
 * GeoRepository (§11.1) arrive in step 1.2 and replace direct queries.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  readonly pool: Pool;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 5,
      connectionTimeoutMillis: 3000,
    });
    this.pool.on('error', (err) => this.logger.warn(`Idle client error: ${err.message}`));
  }

  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async postgisVersion(): Promise<string | null> {
    try {
      const res = await this.pool.query<{ v: string }>('SELECT PostGIS_Lib_Version() AS v');
      return res.rows[0]?.v ?? null;
    } catch {
      return null;
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
