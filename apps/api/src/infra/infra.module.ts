import { Global, Module } from '@nestjs/common';
import { loadServerEnv } from '@yetari/config';
import { JobQueueService } from './job-queue.service';
import { RedisService } from './redis.service';
import { SERVER_ENV } from './tokens';

@Global()
@Module({
  providers: [
    { provide: SERVER_ENV, useFactory: () => loadServerEnv() },
    RedisService,
    JobQueueService,
  ],
  exports: [SERVER_ENV, RedisService, JobQueueService],
})
export class InfraModule {}
