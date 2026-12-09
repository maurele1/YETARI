import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { RulesModule } from '../rules/rules.module';
import { AdminExceptionsController, DevRefundController, OrderExceptionsController, RiderIssuesController } from './exceptions.controller';
import { ExceptionsService } from './exceptions.service';

/** Order exceptions (§16.27): catalogue, timers, watchdogs, escalations, rider reports and the team's queue. */
@Module({
  imports: [OrdersModule, RulesModule, AuthModule],
  controllers: [OrderExceptionsController, RiderIssuesController, AdminExceptionsController, DevRefundController],
  providers: [ExceptionsService],
  exports: [ExceptionsService],
})
export class ExceptionsModule {}
