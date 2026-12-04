import { Global, Module } from '@nestjs/common';
import { loadServerEnv } from '@yetari/config';
import { DatabaseService } from './database.service';
import { RedisService } from './redis.service';
import { SERVER_ENV } from './tokens';

@Global()
@Module({
  providers: [
    { provide: SERVER_ENV, useFactory: () => loadServerEnv() },
    DatabaseService,
    RedisService,
  ],
  exports: [SERVER_ENV, DatabaseService, RedisService],
})
export class InfraModule {}
