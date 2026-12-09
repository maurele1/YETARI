import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentPrincipal, Public, RequirePermission } from '../auth/decorators';
import { assertCan, can, hasMembership, type Principal } from '../auth/principal';
import { badRequest, forbidden, parse } from '../common/errors';
import { AdminOrderQuery, CallInput, DispatchInput, ParcelOptionsQuery, FailInput, HandoverInput, LiveLocationInput, PushDeviceInput, ReleaseInput, RiderApprovalInput, RiderAvailabilityInput, RiderVehicleInput, RiderLocationsInput, SearchQuery } from '../contracts/delivery-schemas';
import { readRaw } from '../media/media.controller';
import { OrdersService, presentOrder } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { z } from 'zod';
import { AdminDeliveryService } from './admin-delivery.service';
import { ContactService } from './contact.service';
import { CustomerService } from './customer.service';
import { DispatchService } from './dispatch.service';
import { NotificationsService } from './notifications.service';
import { ProofPhotoService } from './proof-photo.service';
import { RiderService } from './rider.service';

const OK = 200; // not-a-rule: HTTP status
const NO_CONTENT = 204; // not-a-rule: HTTP status
const PickupInput = z.object({ version: z.number().int().optional() });
const DeliverInput = z.object({ code: z.string().trim().min(4).max(8) });

function riderId(p: Principal): string {
  if (!hasMembership(p, 'RIDER')) throw forbidden('RIDER_NOT_ELIGIBLE');
  return p.userId;
}

/** YETARI Rider app (delivery riders only, §17.0). */
@Controller('v1/rider')
export class RiderController {
  constructor(private readonly riders: RiderService) {}

  @Get('status')
  status(@CurrentPrincipal() p: Principal) {
    return this.riders.status(riderId(p));
  }

  @Put('availability')
  availability(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    return this.riders.setAvailability(riderId(p), parse(RiderAvailabilityInput, body).availability);
  }

  @Post('locations')
  @HttpCode(OK)
  locations(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    return this.riders.locations(riderId(p), parse(RiderLocationsInput, body).points);
  }

  @Get('jobs/:orderId')
  job(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string) {
    return this.riders.job(riderId(p), orderId);
  }

  @Post('jobs/:orderId/pickup')
  @HttpCode(OK)
  pickup(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string, @Body() body: unknown) {
    return this.riders.pickup(riderId(p), orderId, parse(PickupInput, body ?? {}).version);
  }

  /** The customer's delivery code at the door (§10.3). */
  @Post('jobs/:orderId/deliver')
  @HttpCode(OK)
  deliver(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string, @Body() body: unknown) {
    return this.riders.deliver(riderId(p), orderId, parse(DeliverInput, body).code);
  }

  @Post('jobs/:orderId/fail')
  @HttpCode(OK)
  fail(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string, @Body() body: unknown) {
    const input = parse(FailInput, body);
    return this.riders.fail(riderId(p), orderId, input.reason, input.reasonCode);
  }

  @Post('jobs/:orderId/cash-collected')
  @HttpCode(OK)
  cash(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string) {
    return this.riders.cashCollected(riderId(p), orderId);
  }

  /** Optional proof-of-delivery photo (§16.9): the raw image is the body. */
  @Post('jobs/:orderId/proof-photo')
  @HttpCode(OK)
  async proof(@CurrentPrincipal() p: Principal, @Param('orderId', new ParseUUIDPipe()) orderId: string, @Req() req: Request) {
    if (!String(req.headers['content-type'] ?? '').startsWith('image/')) throw badRequest('PHOTO_INVALID');
    return this.riders.proofPhoto(riderId(p), orderId, await readRaw(req));
  }

  @Post('offers/:id/accept')
  @HttpCode(OK)
  async accept(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.riders.acceptOffer(riderId(p), id);
    return o;
  }

  @Post('offers/:id/reject')
  @HttpCode(NO_CONTENT)
  async reject(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.riders.rejectOffer(riderId(p), id);
  }
}

/** Handover codes and tracking around an order (§10.3, §12.1). */
@Controller('v1/orders')
export class OrderDeliveryController {
  constructor(
    private readonly orders: OrdersService,
    private readonly customers: CustomerService,
    private readonly riders: RiderService,
    private readonly proofs: ProofPhotoService,
    private readonly contacts: ContactService,
  ) {}

  /** A number to call about this order, active orders only (plus grace), logged (§16.6). */
  @Post(':id/call')
  @HttpCode(OK)
  call(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(CallInput, body);
    return this.contacts.call(p, id, input.to, input.as);
  }

  /** The customer shares their live position with the rider for this delivery (§16.23). */
  @Put(':id/live-location')
  shareLocation(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.customers.shareLocation(p.userId, id, parse(LiveLocationInput, body));
  }

  @Delete(':id/live-location')
  stopSharing(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.customers.stopSharing(p.userId, id);
  }

  /** The customer's own code; rider and merchant APIs never return it. */
  @Get(':id/handover-code')
  async code(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    if (o.customerId !== p.userId) throw forbidden('FORBIDDEN');
    return this.orders.revealHandoverCode(o.id);
  }

  /** Code given at the counter (merchant, pickup) or the door (rider, delivery). */
  @Post(':id/handover')
  @HttpCode(OK)
  async handover(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(HandoverInput, body);
    if (input.as === 'RIDER') return this.riders.deliver(riderId(p), id, input.code);
    const o = await this.orders.get(id);
    const actor = this.orders.actorFor(p, o, 'MERCHANT');
    if (o.fulfilmentMethod === 'DELIVERY' || o.fulfilmentStatus !== 'READY_FOR_PICKUP') throw badRequest('TRANSITION_NOT_ALLOWED');
    return this.orders.completeHandover(o, input.code, actor);
  }

  @Get(':id/tracking')
  async tracking(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    if (!this.orders.canView(p, o)) throw forbidden('FORBIDDEN');
    return this.customers.tracking(o);
  }

  @Get(':id/reorder')
  reorder(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.customers.reorder(p.userId, id);
  }

  @Get(':id/proof-photo')
  async proof(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const o = await this.orders.get(id);
    if (!this.orders.canView(p, o)) throw forbidden('FORBIDDEN');
    const file = await this.proofs.read(o);
    res.setHeader('content-type', 'image/webp');
    res.setHeader('cache-control', 'private, no-store');
    res.send(file);
  }
}

/** Customer conveniences (§16.9) and push devices. */
@Controller('v1')
export class CustomerDeliveryController {
  constructor(
    private readonly customers: CustomerService,
    private readonly notifications: NotificationsService,
  ) {}

  @Public()
  @Get('catalogue/search')
  search(@Query() q: unknown) {
    const input = parse(SearchQuery, q);
    return this.customers.search(input.city, input.q);
  }

  @Public()
  @Get('parcels/options')
  parcelOptions(@Query() q: unknown) {
    return this.customers.parcelOptions(parse(ParcelOptionsQuery, q).country);
  }

  @Get('me/favourites')
  favourites(@CurrentPrincipal() p: Principal, @Query('city', new ParseUUIDPipe()) city: string) {
    return this.customers.favourites(p.userId, city);
  }

  @Put('me/favourites/:storeId')
  addFavourite(@CurrentPrincipal() p: Principal, @Param('storeId', new ParseUUIDPipe()) storeId: string) {
    return this.customers.setFavourite(p.userId, storeId, true);
  }

  @Delete('me/favourites/:storeId')
  removeFavourite(@CurrentPrincipal() p: Principal, @Param('storeId', new ParseUUIDPipe()) storeId: string) {
    return this.customers.setFavourite(p.userId, storeId, false);
  }

  @Put('me/push-devices')
  @HttpCode(NO_CONTENT)
  async addDevice(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const input = parse(PushDeviceInput, body);
    await this.notifications.registerDevice(p.userId, input.token, input.app);
  }

  @Delete('me/push-devices/:token')
  @HttpCode(NO_CONTENT)
  async removeDevice(@CurrentPrincipal() p: Principal, @Param('token') token: string) {
    await this.notifications.forgetDevice(p.userId, token);
  }
}

/** Operations: live orders, riders with their last position time, manual dispatch (§9, §12.1). */
@Controller('v1/admin')
export class AdminDeliveryController {
  constructor(
    private readonly admin: AdminDeliveryService,
    private readonly dispatch: DispatchService,
    private readonly orders: OrdersService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('live-orders')
  @RequirePermission('orders.VIEW')
  async liveOrders(@CurrentPrincipal() p: Principal, @Query() q: unknown) {
    const input = parse(AdminOrderQuery, q);
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: input.city }, select: { countryCode: true } });
    assertCan(p, 'orders.VIEW', { countryCode: city.countryCode, cityId: input.city });
    return this.admin.orders(input);
  }

  @Get('riders')
  @RequirePermission('riders.VIEW')
  async riders(@CurrentPrincipal() p: Principal, @Query('city', new ParseUUIDPipe()) cityId: string) {
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: cityId }, select: { countryCode: true } });
    const place = { countryCode: city.countryCode, cityId };
    assertCan(p, 'riders.VIEW', place);
    return this.admin.riders(cityId, can(p, 'phoneNumbers.VIEW', place));
  }

  @Post('orders/:id/dispatch')
  @RequirePermission('dispatch.EDIT')
  async offer(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(DispatchInput, body);
    await this.dispatch.offerByHand(p, id, input.riderId, input.reason);
    return (await this.admin.orders({ city: (await this.orders.get(id)).cityId, view: 'all', ids: [id] })).items[0];
  }

  /** Every offer of an order with the dispatcher's reasoning (§16.18 audits and disputes). */
  @Get('orders/:id/offers')
  @RequirePermission('dispatch.VIEW')
  async offers(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const o = await this.orders.get(id);
    assertCan(p, 'dispatch.VIEW', { countryCode: o.countryCode, cityId: o.cityId });
    return this.admin.offers(o.id);
  }

  /** Approve, suspend, deactivate or reject a rider with a reason (§16.5); full onboarding comes with step 1.9. */
  @Put('riders/:id/approval')
  @RequirePermission('riders.EDIT')
  async approval(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(RiderApprovalInput, body);
    const r = await this.dispatch.setRiderStatus(p, id, input.status, input.reason);
    return { id: r.userId, approval: r.status, reason: r.statusReason };
  }

  @Put('riders/:id/vehicle')
  @RequirePermission('riders.EDIT')
  vehicle(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.dispatch.setRiderVehicle(p, id, parse(RiderVehicleInput, body));
  }

  @Post('orders/:id/release')
  @RequirePermission('dispatch.EDIT')
  @HttpCode(OK)
  async release(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.dispatch.release(p, id, parse(ReleaseInput, body).reason);
    return presentOrder(await this.orders.get(id));
  }
}
