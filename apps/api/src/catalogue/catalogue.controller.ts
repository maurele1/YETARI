import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentPrincipal, Public, RequirePermission } from '../auth/decorators';
import { assertCan, can, canActOnStore, type Principal } from '../auth/principal';
import { ReasonBody } from '../contracts/admin-schemas';
import { z } from 'zod';
import {
  MerchantInput,
  MerchantStatusInput,
  OrderListQuery,
  ProductInput,
  ProductListQuery,
  ProductReportInput,
  ProductUpdate,
  StoreExceptionInput,
  StoreHoursInput,
  StoreInput,
  StoreListQuery,
  StoreStatusInput,
  StoreUpdate,
} from '../contracts/schemas';
import { forbidden, notFound, parse } from '../common/errors';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogueService } from './catalogue.service';
import { ModerationService } from './moderation.service';
import { ProductsService } from './products.service';

const VerifyInput = z.object({ verified: z.boolean(), reason: z.string().trim().min(1).max(500) });

/** Customer browsing (§16.15 customer side). Public: no sign-in needed to look. */
@Controller('v1/catalogue')
export class PublicCatalogueController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly products: ProductsService,
    private readonly moderation: ModerationService,
  ) {}

  @Public()
  @Get('categories')
  categories() {
    return this.catalogue.categories();
  }

  @Public()
  @Get('stores/:id/products')
  storeProducts(@Param('id', new ParseUUIDPipe()) id: string, @Query() q: unknown) {
    return this.products.customerList(id, parse(ProductListQuery, q));
  }

  /** Product page: photo gallery and variant picker (§16.15). */
  @Public()
  @Get('products/:id')
  product(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.products.customerProduct(id);
  }

  /** Signed-in customers report a product (§16.15). */
  @Post('products/:id/reports')
  report(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.moderation.report(id, p.userId, parse(ProductReportInput, body));
  }

  @Public()
  @Get('stores')
  stores(@Query() q: unknown) {
    return this.catalogue.listStores(parse(StoreListQuery, q));
  }

  @Public()
  @Get('stores/:id')
  store(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.catalogue.storeDetail(id);
  }
}

/** Store controls for the merchant's own staff (§16.3): open, busy, pause, close; incoming orders. */
@Controller('v1/partner/stores')
export class PartnerStoresController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly orders: OrdersService,
    private readonly prisma: PrismaService,
  ) {}

  private async storeFor(p: Principal, id: string) {
    const store = await this.prisma.store.findUnique({ where: { id }, select: { id: true, merchantId: true, cityId: true, merchant: { select: { countryCode: true } } } });
    if (!store) throw notFound('STORE_NOT_FOUND');
    const staff = can(p, 'merchants.EDIT', { countryCode: store.merchant.countryCode, cityId: store.cityId });
    if (!staff && !canActOnStore(p, store.merchantId, store.id, 'ORDERS')) throw forbidden('FORBIDDEN');
    return store;
  }

  @Post(':id/status')
  async status(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.storeFor(p, id);
    const s = await this.catalogue.setStatus(id, parse(StoreStatusInput, body), { id: p.userId, ip: p.ip });
    return { id: s.id, status: s.status, busyExtraMinutes: s.busyExtraMinutes };
  }

  @Get(':id/orders')
  async listOrders(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: unknown) {
    await this.storeFor(p, id);
    return this.orders.listForStore(id, parse(OrderListQuery, q));
  }
}

/** Admin: merchants, stores, hours, holidays and products (merchants.*). */
@Controller('v1/admin')
@RequirePermission('merchants.VIEW')
export class AdminCatalogueController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly products: ProductsService,
    private readonly prisma: PrismaService,
  ) {}

  private actor(p: Principal) {
    return { id: p.userId, ip: p.ip };
  }

  private async storeTarget(id: string) {
    const s = await this.prisma.store.findUnique({ where: { id }, select: { cityId: true, merchant: { select: { countryCode: true } } } });
    if (!s) throw notFound('STORE_NOT_FOUND');
    return { countryCode: s.merchant.countryCode, cityId: s.cityId };
  }

  @Get('merchants')
  async merchants(@CurrentPrincipal() p: Principal, @Query('country') country?: string) {
    const rows = await this.catalogue.listMerchants(country ? { countryCode: country } : {});
    return rows.filter((m) => can(p, 'merchants.VIEW', { countryCode: m.countryCode }) || m.stores.some((s) => can(p, 'merchants.VIEW', { countryCode: m.countryCode, cityId: s.cityId })));
  }

  @Post('merchants')
  async createMerchant(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const input = parse(MerchantInput, body);
    assertCan(p, 'merchants.EDIT', { countryCode: input.countryCode });
    return this.catalogue.createMerchant(input, this.actor(p));
  }

  /** Approve or suspend (an approved merchant's stores become visible, §16.29). */
  @Patch('merchants/:id/status')
  async merchantStatus(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const m = await this.prisma.merchant.findUnique({ where: { id }, select: { countryCode: true } });
    if (!m) throw notFound('MERCHANT_NOT_FOUND');
    assertCan(p, 'merchants.APPROVE', { countryCode: m.countryCode });
    const input = parse(MerchantStatusInput, body);
    return this.catalogue.setMerchantStatus(id, input.status, input.reason, this.actor(p));
  }

  @Post('merchants/:id/stores')
  async createStore(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(StoreInput, body);
    const city = await this.prisma.city.findUnique({ where: { id: input.cityId }, select: { countryCode: true } });
    if (!city) throw notFound('CITY_NOT_FOUND');
    assertCan(p, 'merchants.EDIT', { countryCode: city.countryCode, cityId: input.cityId });
    return this.catalogue.createStore(id, input, this.actor(p));
  }

  @Get('stores/:id')
  async store(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    assertCan(p, 'merchants.VIEW', await this.storeTarget(id));
    return this.catalogue.storeDetail(id, { includeInactive: true });
  }

  @Patch('stores/:id')
  async updateStore(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'merchants.EDIT', await this.storeTarget(id));
    return this.catalogue.updateStore(id, parse(StoreUpdate, body), this.actor(p));
  }

  @Put('stores/:id/hours')
  async hours(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'merchants.EDIT', await this.storeTarget(id));
    return this.catalogue.setHours(id, parse(StoreHoursInput, body), this.actor(p));
  }

  @Put('stores/:id/exceptions')
  async exception(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'merchants.EDIT', await this.storeTarget(id));
    return this.catalogue.setException(id, parse(StoreExceptionInput, body), this.actor(p));
  }

  @Delete('stores/:id/exceptions/:date')
  async removeException(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Param('date') date: string, @Body() body: unknown) {
    assertCan(p, 'merchants.EDIT', await this.storeTarget(id));
    await this.catalogue.removeException(id, date, parse(ReasonBody, body).reason, this.actor(p));
    return { removed: true };
  }

  @Post('stores/:id/status')
  async storeStatus(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'merchants.EDIT', await this.storeTarget(id));
    const s = await this.catalogue.setStatus(id, parse(StoreStatusInput, body), this.actor(p));
    return { id: s.id, status: s.status, busyExtraMinutes: s.busyExtraMinutes };
  }

  @Post('stores/:id/products')
  async createProduct(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'merchants.EDIT', await this.storeTarget(id));
    return this.products.create(id, parse(ProductInput, body), this.actor(p));
  }

  @Patch('products/:id')
  async updateProduct(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const product = await this.prisma.product.findUnique({ where: { id }, select: { storeId: true } });
    if (!product) throw notFound('PRODUCT_NOT_FOUND');
    assertCan(p, 'merchants.EDIT', await this.storeTarget(product.storeId));
    return this.products.update(id, parse(ProductUpdate, body), this.actor(p));
  }

  /** "Verified" badge (merchants.APPROVE); verified stores' new photos skip moderation. */
  @Post('stores/:id/verify')
  @HttpCode(200) // not-a-rule: HTTP status
  async verify(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(VerifyInput, body);
    assertCan(p, 'merchants.APPROVE', await this.storeTarget(id));
    return this.catalogue.verifyStore(id, input.verified, input.reason, this.actor(p));
  }}
