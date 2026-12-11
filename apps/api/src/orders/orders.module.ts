import { Module } from '@nestjs/common';
import { AddressesService } from '../addresses/addresses.service';
import { AdminCatalogueController, PartnerStoresController, PublicCatalogueController } from '../catalogue/catalogue.controller';
import { CatalogueService } from '../catalogue/catalogue.service';
import { ProductsService } from '../catalogue/products.service';
import { StockService } from '../catalogue/stock.service';
import { AdminCatalogueModerationController, PartnerCatalogueController } from '../catalogue/partner-catalogue.controller';
import { ChangeRequestsService } from './change-requests.service';
import { ModerationService } from '../catalogue/moderation.service';
import { MerchantStaffService } from '../catalogue/merchant-staff.service';
import { BulkController } from '../catalogue/bulk/bulk.controller';
import { BulkService } from '../catalogue/bulk/bulk.service';
import { AuthModule } from '../auth/auth.module';
import { ReadinessService } from '../catalogue/readiness.service';
import { PricingModule } from '../pricing/pricing.module';
import { RulesModule } from '../rules/rules.module';
import { LiveModule } from '../live/live.module';
import { HandoverService } from './handover.service';
import { OrderEvents } from './order-events';
import { IdempotencyService } from './idempotency.service';
import { AddressCheckController, AddressesController, AdminOrdersController, OrdersController, QuotesController } from './orders.controller';
import { OrdersService } from './orders.service';
import { QuoteService } from './quote.service';
import { OrderStateService } from './state/order-state.service';
import { CancellationService } from './cancellation/cancellation.service';
import { CapacityService } from './capacity.service';
import { LedgerService } from '../money/ledger.service';
import { RefundsService } from '../money/refunds.service';
import { RefundOutcomesService } from '../money/refund-outcomes.service';

/** Catalogue, stock, addresses, quotes and orders, with cancellations, refunds and the ledger (steps 1.4–1.5, 1.7b). */
@Module({
  imports: [RulesModule, PricingModule, AuthModule, LiveModule],
  controllers: [PublicCatalogueController, PartnerStoresController, AdminCatalogueController, PartnerCatalogueController, AdminCatalogueModerationController, BulkController, AddressesController, AddressCheckController, QuotesController, OrdersController, AdminOrdersController],
  providers: [CatalogueService, ProductsService, StockService, ChangeRequestsService, ModerationService, MerchantStaffService, BulkService, ReadinessService, AddressesService, QuoteService, IdempotencyService, OrderStateService, OrdersService, OrderEvents, HandoverService, CancellationService, LedgerService, RefundsService, RefundOutcomesService, CapacityService],
  exports: [CapacityService, CancellationService, LedgerService, RefundsService, RefundOutcomesService, OrderStateService, OrdersService, QuoteService, CatalogueService, ProductsService, OrderEvents, HandoverService, StockService],
})
export class OrdersModule {}
