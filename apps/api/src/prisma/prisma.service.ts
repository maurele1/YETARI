import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import type { ServerEnv } from '@yetari/config';
import { PrismaClient } from '../generated/prisma/client';
import { SERVER_ENV } from '../infra/tokens';

/** Prisma 7 client over node-postgres (driver adapter). */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 10 }) });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
