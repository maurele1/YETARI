import { Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import type { HealthResponse } from '@yetari/shared-types';
import { DatabaseService } from '../infra/database.service';
import { RedisService } from '../infra/redis.service';
import { SERVER_ENV } from '../infra/tokens';
import { API_VERSION } from '../version';

@Injectable()
export class HealthService {
  constructor(
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  async check(): Promise<HealthResponse> {
    const [database, postgis, redis] = await Promise.all([
      this.db.ping(),
      this.db.postgisVersion(),
      this.redis.ping(),
    ]);
    const checks = {
      database: database ? 'up' : 'down',
      postgis: postgis ? 'up' : 'down',
      redis: redis ? 'up' : 'down',
    } as const;
    const allUp = Object.values(checks).every((s) => s === 'up');
    return {
      status: allUp ? 'ok' : 'degraded',
      service: 'yetari-api',
      version: API_VERSION,
      environment: this.env.APP_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      checks,
    };
  }
}
