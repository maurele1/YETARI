import { Controller, Get, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, can, type Principal } from '../auth/principal';
import { PrismaService } from '../prisma/prisma.service';
import { GeoRepository } from './geo.repository';

/** Read-only geography for the admin (zone drawing tools arrive in step 1.4, §16.22). */
@Controller('v1/admin/geo')
@RequirePermission('geo.VIEW')
export class AdminGeoController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
  ) {}

  @Get('countries')
  async countries(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.country.findMany({
      orderBy: { code: 'asc' },
      include: {
        cities: { orderBy: { slug: 'asc' }, select: { id: true, slug: true, nameFr: true, nameEn: true, enabled: true, timeZone: true } },
        taxes: { orderBy: { code: 'asc' } },
      },
    });
    // Only countries and cities inside the person's scope (§16.25).
    return rows
      .filter((c) => can(p, 'geo.VIEW', { countryCode: c.code }) || c.cities.some((city) => can(p, 'geo.VIEW', { countryCode: c.code, cityId: city.id })))
      .map((c) => ({ ...c, cities: c.cities.filter((city) => can(p, 'geo.VIEW', { countryCode: c.code, cityId: city.id })) }));
  }

  @Get('cities/:id/zones')
  async zones(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const city = await this.prisma.city.findUnique({ where: { id }, select: { id: true, countryCode: true } });
    if (!city) throw new NotFoundException('City not found');
    assertCan(p, 'geo.VIEW', { countryCode: city.countryCode, cityId: city.id });
    return this.geo.listZones(id);
  }
}
