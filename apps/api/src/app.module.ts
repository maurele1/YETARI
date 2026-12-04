import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';

@Module({ imports: [InfraModule, HealthModule] })
export class AppModule {}
