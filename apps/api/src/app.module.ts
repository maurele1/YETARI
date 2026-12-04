import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { PrismaModule } from './prisma/prisma.module';
import { RulesModule } from './rules/rules.module';

@Module({ imports: [InfraModule, PrismaModule, AuditModule, HealthModule, RulesModule] })
export class AppModule {}
