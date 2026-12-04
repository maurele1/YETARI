import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { expect } from 'vitest';
import type { ScopeContext } from '../../../src/rules/scope.service';

/**
 * Core end-to-end journeys run by the switch matrix under every module-off
 * configuration (§16.52). Each later step registers its journeys here
 * (quote → order → pay → deliver, pickup paid on site, parcels…).
 */
export interface Journey {
  name: string;
  run(app: INestApplication, ctx: ScopeContext): Promise<void>;
}

export const CORE_JOURNEYS: Journey[] = [
  {
    name: 'API is healthy',
    async run(app) {
      const res = await request(app.getHttpServer()).get('/health');
      expect(res.status).toBe(200);
    },
  },
  {
    name: 'apps can load their server-driven switches',
    async run(app, ctx) {
      const res = await request(app.getHttpServer()).get(`/v1/config/switches?country=${ctx.countryCode ?? ''}`);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.modules).length).toBeGreaterThan(0);
    },
  },
];
