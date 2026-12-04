import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { normalisePhone } from '../auth/identity';
import { badRequest, notFound } from '../common/errors';
import type { AddressCheckInput, AddressInput } from '../contracts/schemas';
import type { Address as AddressRow } from '../generated/prisma/client';
import { GeoRepository, type LatLng, type ZoneRow } from '../geo/geo.repository';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

const MAX_SAVED = 50; // not-a-rule: list size for one customer

/**
 * Customer addresses (§12.1): GPS or manually placed pin + landmark + quartier
 * + reachable contact (validated per country). Out-of-zone pins are kept but
 * marked, and refused at quote time with a clear message.
 */
@Injectable()
export class AddressesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly rules: RulesService,
  ) {}

  async check(input: z.infer<typeof AddressCheckInput>) {
    const zone = await this.geo.operatingZoneAt(input.location);
    const threshold = (await this.rules.get('zones.pin.lowAccuracyMeters', zone ? { zoneId: zone.id } : {})).value as number;
    return {
      inZone: Boolean(zone),
      zone: zone ? { id: zone.id, name: { fr: zone.nameFr, en: zone.nameEn } } : null,
      cityId: zone?.cityId ?? null,
      lowAccuracy: input.accuracyMeters !== null && input.accuracyMeters !== undefined && input.accuracyMeters > threshold,
    };
  }

  /** Country phone rules for a pin: the zone's country, else the customer's own country. */
  async phoneCountryFor(zone: ZoneRow | null, userId: string) {
    let code: string | null = null;
    if (zone) code = (await this.prisma.city.findUniqueOrThrow({ where: { id: zone.cityId }, select: { countryCode: true } })).countryCode;
    if (!code) code = (await this.prisma.user.findUnique({ where: { id: userId }, select: { countryCode: true } }))?.countryCode ?? null;
    if (!code) throw badRequest('OUT_OF_ZONE');
    return this.prisma.country.findUniqueOrThrow({ where: { code } });
  }

  async list(userId: string) {
    const rows = await this.prisma.address.findMany({ where: { userId, archivedAt: null }, orderBy: { updatedAt: 'desc' }, take: MAX_SAVED });
    return this.present(rows);
  }

  async create(userId: string, input: z.infer<typeof AddressInput>) {
    const count = await this.prisma.address.count({ where: { userId, archivedAt: null } });
    if (count >= MAX_SAVED) throw badRequest('TOO_MANY_ADDRESSES');
    const zone = await this.geo.operatingZoneAt(input.location);
    const country = await this.phoneCountryFor(zone, userId);
    const contactPhone = normalisePhone(input.contactPhone, country);
    const row = await this.prisma.$transaction(async (tx) => {
      const a = await tx.address.create({
        data: {
          userId,
          label: input.label ?? null,
          pinSource: input.pinSource,
          accuracyMeters: input.accuracyMeters ?? null,
          landmark: input.landmark,
          quartier: input.quartier,
          details: input.details ?? null,
          contactName: input.contactName,
          contactPhone,
          cityId: zone?.cityId ?? null,
        },
      });
      await this.geo.setAddressLocation(a.id, input.location, tx);
      return a;
    });
    return (await this.present([row]))[0];
  }

  async update(userId: string, id: string, input: Partial<z.infer<typeof AddressInput>>) {
    const existing = await this.prisma.address.findFirst({ where: { id, userId, archivedAt: null } });
    if (!existing) throw notFound('ADDRESS_NOT_FOUND');
    const zone = input.location ? await this.geo.operatingZoneAt(input.location) : null;
    const country = input.contactPhone ? await this.phoneCountryFor(zone, userId) : null;
    // Past orders keep their own snapshot (§2A.6): editing a saved address never changes them.
    const row = await this.prisma.$transaction(async (tx) => {
      const a = await tx.address.update({
        where: { id },
        data: {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.pinSource ? { pinSource: input.pinSource } : {}),
          ...(input.accuracyMeters !== undefined ? { accuracyMeters: input.accuracyMeters } : {}),
          ...(input.landmark ? { landmark: input.landmark } : {}),
          ...(input.quartier ? { quartier: input.quartier } : {}),
          ...(input.details !== undefined ? { details: input.details } : {}),
          ...(input.contactName ? { contactName: input.contactName } : {}),
          ...(country && input.contactPhone ? { contactPhone: normalisePhone(input.contactPhone, country) } : {}),
          ...(input.location ? { cityId: zone?.cityId ?? null } : {}),
        },
      });
      if (input.location) await this.geo.setAddressLocation(id, input.location, tx);
      return a;
    });
    return (await this.present([row]))[0];
  }

  async archive(userId: string, id: string) {
    const r = await this.prisma.address.updateMany({ where: { id, userId, archivedAt: null }, data: { archivedAt: new Date() } });
    if (r.count === 0) throw notFound('ADDRESS_NOT_FOUND');
  }

  async getOwned(userId: string, id: string): Promise<AddressRow & { location: LatLng }> {
    const row = await this.prisma.address.findFirst({ where: { id, userId, archivedAt: null } });
    if (!row) throw notFound('ADDRESS_NOT_FOUND');
    const location = (await this.geo.addressLocations([id])).get(id);
    if (!location) throw notFound('ADDRESS_NOT_FOUND');
    return { ...row, location };
  }

  private async present(rows: AddressRow[]) {
    const locations = await this.geo.addressLocations(rows.map((r) => r.id));
    const out = [];
    for (const r of rows) {
      const location = locations.get(r.id) as LatLng;
      const zone = await this.geo.operatingZoneAt(location);
      out.push({
        id: r.id,
        label: r.label,
        location,
        pinSource: r.pinSource,
        accuracyMeters: r.accuracyMeters,
        landmark: r.landmark,
        quartier: r.quartier,
        details: r.details,
        contactName: r.contactName,
        contactPhone: r.contactPhone,
        cityId: zone?.cityId ?? r.cityId,
        zoneId: zone?.id ?? null,
        inZone: Boolean(zone),
      });
    }
    return out;
  }
}
