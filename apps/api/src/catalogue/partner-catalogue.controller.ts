import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, can, type Principal } from '../auth/principal';
import { ReasonBody } from '../contracts/admin-schemas';
import {
  AvailabilityInput,
  ModerationDecisionInput,
  PartnerProductQuery,
  ProductInput,
  ProductPhotosInput,
  ProductUpdate,
  PublishInput,
  ReportDecisionInput,
  StaffInput,
  StaffUpdate,
  StockInput,
  StoreCategoryInput,
  StoreExceptionInput,
  StoreHoursInput,
  PartnerStoreUpdate,
  VariantInput,
  VariantPriceInput,
  VariantUpdate,
} from '../contracts/schemas';
import { badRequest, forbidden, parse } from '../common/errors';
import { CatalogueService } from './catalogue.service';
import { MerchantStaffService } from './merchant-staff.service';
import { ModerationService } from './moderation.service';
import { ProductsService } from './products.service';
import { StoreAccess } from './store-access';

const NO_CONTENT = 204; // not-a-rule: HTTP status
const MOVEMENTS_PAGE = 100; // not-a-rule: list page size
const TermsInput = z.object({ version: z.string().min(1).max(40) });

/**
 * YETARI Partner app and web portal (§16.15): each call is checked on the
 * server against the caller's permissions for that store (§2A.2). Platform
 * staff with merchants.EDIT in the store's country or city may act too.
 */
@Controller('v1/partner')
export class PartnerCatalogueController {
  constructor(
    private readonly access: StoreAccess,
    private readonly catalogue: CatalogueService,
    private readonly products: ProductsService,
    private readonly staff: MerchantStaffService,
  ) {}

  private actor(p: Principal) {
    return { id: p.userId, ip: p.ip };
  }

  // ───── Merchants, terms and staff ─────

  @Get('merchants')
  merchants(@CurrentPrincipal() p: Principal) {
    return this.staff.mine(p);
  }

  /** The owner accepts the current merchant terms; stores cannot open before (§16.15, §16.13). */
  @Post('merchants/:id/terms')
  @HttpCode(200) // not-a-rule: HTTP status
  terms(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    if (!this.access.isOwner(p, id)) throw forbidden('FORBIDDEN');
    return this.catalogue.acceptMerchantTerms(id, parse(TermsInput, body).version, this.actor(p));
  }

  @Get('merchants/:id/staff')
  staffList(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.staff.list(p, id);
  }

  @Post('merchants/:id/staff')
  staffAdd(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.staff.add(p, id, parse(StaffInput, body));
  }

  @Patch('merchants/:id/staff/:membershipId')
  staffUpdate(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Param('membershipId', new ParseUUIDPipe()) mid: string, @Body() body: unknown) {
    return this.staff.update(p, id, mid, parse(StaffUpdate, body));
  }

  @Delete('merchants/:id/staff/:membershipId')
  @HttpCode(NO_CONTENT)
  async staffRemove(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Param('membershipId', new ParseUUIDPipe()) mid: string, @Body() body: unknown) {
    await this.staff.remove(p, id, mid, parse(ReasonBody, body).reason);
  }

  // ───── Store page ─────

  @Get('stores/:id')
  async store(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.checkAny(p, id, ['ORDERS', 'CATALOGUE', 'STOCK', 'PRICES']);
    return this.catalogue.storeDetail(id, { includeInactive: true });
  }

  @Patch('stores/:id')
  async updateStore(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'CATALOGUE');
    await this.catalogue.updateStore(id, parse(PartnerStoreUpdate, body), this.actor(p));
    return this.catalogue.storeDetail(id, { includeInactive: true });
  }

  @Put('stores/:id/hours')
  async hours(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'CATALOGUE');
    return this.catalogue.setHours(id, parse(StoreHoursInput, body), this.actor(p));
  }

  @Put('stores/:id/exceptions')
  async exception(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'CATALOGUE');
    return this.catalogue.setException(id, parse(StoreExceptionInput, body), this.actor(p));
  }

  // ───── Products ─────

  @Get('stores/:id/products')
  async list(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: unknown) {
    await this.access.checkAny(p, id, ['CATALOGUE', 'STOCK', 'PRICES']);
    return this.products.partnerList(id, parse(PartnerProductQuery, q));
  }

  @Post('stores/:id/products')
  async create(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'CATALOGUE');
    return this.products.create(id, parse(ProductInput, body), this.actor(p));
  }

  /** Barcode or SKU scan (camera) to find a product or update its stock. */
  @Get('stores/:id/lookup')
  async lookup(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Query('code') code?: string) {
    await this.access.checkAny(p, id, ['CATALOGUE', 'STOCK', 'PRICES']);
    if (!code || code.length > 64) throw badRequest('VALIDATION', { fields: ['code'] }); // not-a-rule: barcode/SKU field length
    return this.products.lookup(id, code.trim());
  }

  @Get('stores/:id/stock-alerts')
  async alerts(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.check(p, id, 'STOCK');
    return this.products.alerts(id);
  }

  @Get('products/:id')
  async product(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.checkAny(p, await this.products.storeOf(id), ['CATALOGUE', 'STOCK', 'PRICES']);
    return this.products.presentOne(id, 'merchant');
  }

  @Patch('products/:id')
  async update(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ProductUpdate, body);
    const t = await this.access.forProduct(p, id, 'CATALOGUE');
    if (input.priceMinor !== undefined && !this.access.allowed(p, t, 'PRICES')) throw forbidden('FORBIDDEN');
    if (input.inStock !== undefined && !this.access.allowed(p, t, 'STOCK')) throw forbidden('FORBIDDEN');
    return this.products.update(id, input, this.actor(p));
  }

  @Put('products/:id/photos')
  async photos(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.forProduct(p, id, 'CATALOGUE');
    return this.products.setPhotos(id, parse(ProductPhotosInput, body).photoIds, this.actor(p));
  }

  @Post('products/:id/duplicate')
  async duplicate(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.forProduct(p, id, 'CATALOGUE');
    return this.products.duplicate(id, this.actor(p));
  }

  /** Only a product never ordered (and with no stock history) can be deleted; otherwise archive it. */
  @Delete('products/:id')
  @HttpCode(NO_CONTENT)
  async remove(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.forProduct(p, id, 'CATALOGUE');
    await this.products.remove(id, this.actor(p));
  }

  // ───── Variants, prices and stock ─────

  @Post('products/:id/variants')
  async addVariant(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const t = await this.access.forProduct(p, id, 'CATALOGUE');
    if (!this.access.allowed(p, t, 'PRICES')) throw forbidden('FORBIDDEN');
    return this.products.addVariant(id, parse(VariantInput, body), this.actor(p));
  }

  @Patch('variants/:id')
  async updateVariant(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(VariantUpdate, body);
    const t = await this.access.forVariant(p, id, 'CATALOGUE');
    if ((input.trackInventory !== undefined || input.inStock !== undefined || input.lowStockThreshold !== undefined) && !this.access.allowed(p, t, 'STOCK')) throw forbidden('FORBIDDEN');
    return this.products.updateVariant(id, input, this.actor(p));
  }

  @Put('variants/:id/price')
  async price(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.forVariant(p, id, 'PRICES');
    return this.products.setPrice(id, parse(VariantPriceInput, body), this.actor(p));
  }

  @Get('variants/:id/price-history')
  async priceHistory(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.forVariant(p, id, 'PRICES');
    return this.products.priceHistory(id);
  }

  @Put('variants/:id/availability')
  async availability(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.forVariant(p, id, 'STOCK');
    return this.products.setAvailability(id, parse(AvailabilityInput, body).inStock, this.actor(p));
  }

  @Post('variants/:id/stock')
  async stock(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.forVariant(p, id, 'STOCK');
    return this.products.moveStock(id, parse(StockInput, body), this.actor(p));
  }

  @Get('variants/:id/movements')
  async movements(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.access.forVariant(p, id, 'STOCK');
    return this.products.movements(id, MOVEMENTS_PAGE);
  }
}

/** Admin catalogue tools (§16.15): categories, restricted-item approvals, reports, unpublishing, store verification. */
@Controller('v1/admin/catalogue')
@RequirePermission('catalogue.VIEW')
export class AdminCatalogueModerationController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly moderation: ModerationService,
  ) {}

  private actor(p: Principal) {
    return { id: p.userId, ip: p.ip };
  }

  @Get('categories')
  categories() {
    return this.catalogue.categories(true);
  }

  @Put('categories/:key')
  saveCategory(@CurrentPrincipal() p: Principal, @Param('key') key: string, @Body() body: unknown) {
    assertCan(p, 'catalogue.EDIT', {});
    const input = parse(StoreCategoryInput, { ...(body as object), key });
    return this.catalogue.saveCategory(input, this.actor(p));
  }

  @Get('moderation')
  async pending(@CurrentPrincipal() p: Principal) {
    const rows = await this.moderation.pendingProducts();
    return rows
      .filter((r) => can(p, 'catalogue.VIEW', { countryCode: r.store.merchant.countryCode, cityId: r.store.cityId }))
      .map((r) => ({ id: r.id, name: { fr: r.nameFr, en: r.nameEn }, itemClass: r.itemClass, store: { id: r.store.id, name: r.store.name, merchant: r.store.merchant.displayName }, updatedAt: r.updatedAt.toISOString() }));
  }

  @Post('products/:id/moderation')
  @HttpCode(200) // not-a-rule: HTTP status
  async decide(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ModerationDecisionInput, body);
    assertCan(p, 'catalogue.APPROVE', await this.moderation.productScope(id));
    return this.moderation.decideProduct(id, input.decision === 'APPROVE', input.reason, this.actor(p));
  }

  @Post('products/:id/publish')
  @HttpCode(200) // not-a-rule: HTTP status
  async publish(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(PublishInput, body);
    assertCan(p, 'catalogue.EDIT', await this.moderation.productScope(id));
    return this.moderation.setPublished(id, input.published, input.reason, this.actor(p));
  }

  @Get('reports')
  async reports(@CurrentPrincipal() p: Principal) {
    const rows = await this.moderation.reports();
    return rows
      .filter((r) => can(p, 'catalogue.VIEW', { countryCode: r.product.store.merchant.countryCode, cityId: r.product.store.cityId }))
      .map((r) => ({
        id: r.id,
        reason: r.reason,
        note: r.note,
        product: { id: r.product.id, name: { fr: r.product.nameFr, en: r.product.nameEn }, unpublished: r.product.unpublishedAt !== null },
        store: { id: r.product.store.id, name: r.product.store.name },
        createdAt: r.createdAt.toISOString(),
      }));
  }

  @Post('reports/:id')
  @HttpCode(200) // not-a-rule: HTTP status
  async handle(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ReportDecisionInput, body);
    assertCan(p, 'catalogue.EDIT', await this.moderation.reportScope(id));
    return this.moderation.handleReport(id, input.action, input.reason, this.actor(p));
  }
}
