import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { DatabaseService } from '../infra/database.service';

@Module({ controllers: [HealthController], providers: [HealthService, DatabaseService] })
export class HealthModule {}
