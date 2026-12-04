import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { InterimStaffGuard } from '../auth/interim-staff.guard';
import { PrismaService } from '../prisma/prisma.service';
import { GeoRepository } from './geo.repository';

/** Read-only geography for the admin (zone drawing tools arrive in step 1.4, §16.22). */
@Controller('v1/admin/geo')
@UseGuards(InterimStaffGuard)
export class AdminGeoController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
  ) {}

  @Get('countries')
  countries() {
    return this.prisma.country.findMany({
      orderBy: { code: 'asc' },
      include: {
        cities: { orderBy: { slug: 'asc' }, select: { id: true, slug: true, nameFr: true, nameEn: true, enabled: true, timeZone: true } },
        taxes: { orderBy: { code: 'asc' } },
      },
    });
  }

  @Get('cities/:id/zones')
  async zones(@Param('id', new ParseUUIDPipe()) id: string) {
    const city = await this.prisma.city.findUnique({ where: { id }, select: { id: true } });
    if (!city) throw new NotFoundException('City not found');
    return this.geo.listZones(id);
  }
}
