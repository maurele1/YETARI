import { Global, Module } from '@nestjs/common';
import { loadServerEnv } from '@yetari/config';
import { RedisService } from './redis.service';
import { SERVER_ENV } from './tokens';

@Global()
@Module({
  providers: [
    { provide: SERVER_ENV, useFactory: () => loadServerEnv() },
    RedisService,
  ],
  exports: [SERVER_ENV, RedisService],
})
export class InfraModule {}
