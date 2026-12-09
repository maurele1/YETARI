import { Module } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { CALL_PROVIDER, DirectCallProvider, type CallProvider } from '../calls/call-provider';
import { SERVER_ENV } from '../infra/tokens';
import { AuthModule } from '../auth/auth.module';
import { LiveModule } from '../live/live.module';
import { ExceptionsModule } from '../exceptions/exceptions.module';
import { OrdersModule } from '../orders/orders.module';
import { RulesModule } from '../rules/rules.module';
import { AdminDeliveryService } from './admin-delivery.service';
import { AutoDispatchService } from './auto-dispatch.service';
import { ContactService } from './contact.service';
import { CustomerService } from './customer.service';
import { AdminDeliveryController, CustomerDeliveryController, OrderDeliveryController, RiderController } from './delivery.controller';
import { DevPaymentController } from './dev-payment.controller';
import { DispatchService } from './dispatch.service';
import { NotificationsService } from './notifications.service';
import { OrderChannels } from './order-channels';
import { ProofPhotoService } from './proof-photo.service';
import { RiderService } from './rider.service';

/** Delivery (steps 1.6–1.7): rider app, automatic and manual dispatch, handover, calls, live location, tracking, search, favourites, reorder, notifications. */
@Module({
  imports: [OrdersModule, RulesModule, AuthModule, LiveModule, ExceptionsModule],
  controllers: [RiderController, OrderDeliveryController, CustomerDeliveryController, AdminDeliveryController, DevPaymentController],
  providers: [
    DispatchService,
    AutoDispatchService,
    RiderService,
    CustomerService,
    AdminDeliveryService,
    NotificationsService,
    ProofPhotoService,
    OrderChannels,
    ContactService,
    // Only plain dialling for now: no number-masking provider is contracted in Cameroon (§16.6).
    { provide: CALL_PROVIDER, inject: [SERVER_ENV], useFactory: (_env: ServerEnv): CallProvider => new DirectCallProvider() },
  ],
  exports: [DispatchService, AutoDispatchService],
})
export class DeliveryModule {}
