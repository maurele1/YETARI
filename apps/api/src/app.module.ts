import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { LiveModule } from './live/live.module';
import { MapsModule } from './maps/maps.module';
import { MediaModule } from './media/media.module';
import { OrdersModule } from './orders/orders.module';
import { DeliveryModule } from './delivery/delivery.module';
import { ExceptionsModule } from './exceptions/exceptions.module';
import { OpenApiModule } from './contracts/openapi.controller';
import { PricingModule } from './pricing/pricing.module';
import { MessagingModule } from './messaging/messaging.module';
import { PrismaModule } from './prisma/prisma.module';
import { RulesModule } from './rules/rules.module';
import { TeamModule } from './team/team.module';

@Module({
  imports: [InfraModule, PrismaModule, AuditModule, MessagingModule, HealthModule, RulesModule, AuthModule, TeamModule, LiveModule, MapsModule, PricingModule, MediaModule, OrdersModule, ExceptionsModule, DeliveryModule, OpenApiModule],
})
export class AppModule {}
