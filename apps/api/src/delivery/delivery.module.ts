import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LiveModule } from '../live/live.module';
import { OrdersModule } from '../orders/orders.module';
import { RulesModule } from '../rules/rules.module';
import { AdminDeliveryService } from './admin-delivery.service';
import { CustomerService } from './customer.service';
import { AdminDeliveryController, CustomerDeliveryController, OrderDeliveryController, RiderController } from './delivery.controller';
import { DevPaymentController } from './dev-payment.controller';
import { DispatchService } from './dispatch.service';
import { NotificationsService } from './notifications.service';
import { OrderChannels } from './order-channels';
import { ProofPhotoService } from './proof-photo.service';
import { RiderService } from './rider.service';

/** Delivery interfaces (step 1.6): rider app, manual dispatch, handover, tracking, search, favourites, reorder, notifications. */
@Module({
  imports: [OrdersModule, RulesModule, AuthModule, LiveModule],
  controllers: [RiderController, OrderDeliveryController, CustomerDeliveryController, AdminDeliveryController, DevPaymentController],
  providers: [DispatchService, RiderService, CustomerService, AdminDeliveryService, NotificationsService, ProofPhotoService, OrderChannels],
  exports: [DispatchService],
})
export class DeliveryModule {}
