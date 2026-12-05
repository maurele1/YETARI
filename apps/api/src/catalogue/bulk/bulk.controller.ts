import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentPrincipal } from '../../auth/decorators';
import type { Principal } from '../../auth/principal';
import { forbidden, parse } from '../../common/errors';
import { BulkPriceInput, BulkStatusInput, BulkStockInput } from '../../contracts/schemas';
import { readRaw } from '../../media/media.controller';
import { StoreAccess } from '../store-access';
import { BulkService } from './bulk.service';

const ImportQuery = z.object({ format: z.enum(['csv', 'xlsx']), apply: z.enum(['true', 'false']).default('false'), reason: z.string().trim().min(1).max(500) });
const ExportQuery = z.object({ format: z.enum(['csv', 'xlsx']).default('csv') });
const ReportQuery = z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) });
const IMPORT_CAP = 10_000_000; // not-a-rule: matches BulkService's file limit
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Web portal bulk tools (§16.15): import/export, bulk price, stock and status, reports. */
@Controller('v1/partner/stores/:id/catalogue')
export class BulkController {
  constructor(
    private readonly bulk: BulkService,
    private readonly access: StoreAccess,
  ) {}

  @Get('export')
  async export(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: unknown, @Res() res: Response) {
    await this.access.check(p, id, 'CATALOGUE');
    const { format } = parse(ExportQuery, q);
    const name = `catalogue-${id.slice(0, 8)}.${format}`; // not-a-rule: short id in the file name
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    if (format === 'xlsx') {
      res.setHeader('Content-Type', XLSX);
      res.send(await this.bulk.exportXlsx(id));
    } else {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(await this.bulk.exportCsv(id));
    }
  }

  /** Body = the file. `apply=false` previews (line-by-line errors); `apply=true` applies only an error-free file. */
  @Post('import')
  @HttpCode(200) // not-a-rule: HTTP status
  async import(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: unknown, @Req() req: Request) {
    const t = await this.access.check(p, id, 'CATALOGUE');
    // A file can change prices and stock too.
    if (!this.access.allowed(p, t, 'PRICES') || !this.access.allowed(p, t, 'STOCK')) throw forbidden('FORBIDDEN');
    const query = parse(ImportQuery, q);
    const table = await this.bulk.readFile(await readRaw(req, IMPORT_CAP), query.format);
    return this.bulk.import(id, table, query.apply === 'true', query.reason, { id: p.userId, ip: p.ip });
  }

  @Post('bulk/price')
  @HttpCode(200) // not-a-rule: HTTP status
  async price(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'PRICES');
    return this.bulk.price(id, parse(BulkPriceInput, body), { id: p.userId, ip: p.ip });
  }

  @Post('bulk/stock')
  @HttpCode(200) // not-a-rule: HTTP status
  async stock(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'STOCK');
    return this.bulk.stockUpdate(id, parse(BulkStockInput, body), { id: p.userId, ip: p.ip });
  }

  @Post('bulk/status')
  @HttpCode(200) // not-a-rule: HTTP status
  async status(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.access.check(p, id, 'CATALOGUE');
    return this.bulk.status(id, parse(BulkStatusInput, body), { id: p.userId, ip: p.ip });
  }

  @Get('reports')
  async reports(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: unknown) {
    await this.access.check(p, id, 'FINANCE_VIEW');
    const r = parse(ReportQuery, q);
    return this.bulk.report(id, new Date(r.from), new Date(r.to));
  }
}
