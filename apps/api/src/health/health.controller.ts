import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { HealthResponse } from '@yetari/shared-types';
import { Public } from '../auth/decorators';
import { HealthService } from './health.service';

/**
 * Public liveness/readiness endpoint. Returns 200 when every dependency is
 * up and 503 (same body) when degraded, so uptime checks can alert (§16.12).
 * Never exposes secrets or connection strings.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Public()
  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const result = await this.health.check();
    res.status(result.status === 'ok' ? 200 : 503);
    return result;
  }
}
