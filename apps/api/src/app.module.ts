import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { LiveModule } from './live/live.module';
import { MessagingModule } from './messaging/messaging.module';
import { PrismaModule } from './prisma/prisma.module';
import { RulesModule } from './rules/rules.module';
import { TeamModule } from './team/team.module';

@Module({
  imports: [InfraModule, PrismaModule, AuditModule, MessagingModule, HealthModule, RulesModule, AuthModule, TeamModule, LiveModule],
})
export class AppModule {}
