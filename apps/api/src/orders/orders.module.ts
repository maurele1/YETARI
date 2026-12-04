import { Module } from '@nestjs/common';
import { AddressesService } from '../addresses/addresses.service';
import { AdminCatalogueController, PartnerStoresController, PublicCatalogueController } from '../catalogue/catalogue.controller';
import { CatalogueService } from '../catalogue/catalogue.service';
import { ReadinessService } from '../catalogue/readiness.service';
import { PricingModule } from '../pricing/pricing.module';
import { RulesModule } from '../rules/rules.module';
import { IdempotencyService } from './idempotency.service';
import { AddressCheckController, AddressesController, AdminOrdersController, OrdersController, QuotesController } from './orders.controller';
import { OrdersService } from './orders.service';
import { QuoteService } from './quote.service';
import { OrderStateService } from './state/order-state.service';

/** Catalogue, addresses, quotes and orders (step 1.4). */
@Module({
  imports: [RulesModule, PricingModule],
  controllers: [PublicCatalogueController, PartnerStoresController, AdminCatalogueController, AddressesController, AddressCheckController, QuotesController, OrdersController, AdminOrdersController],
  providers: [CatalogueService, ReadinessService, AddressesService, QuoteService, IdempotencyService, OrderStateService, OrdersService],
  exports: [OrderStateService, OrdersService, QuoteService, CatalogueService],
})
export class OrdersModule {}
