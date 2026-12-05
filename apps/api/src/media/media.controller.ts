import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { createReadStream, existsSync } from 'node:fs';
import type { Request, Response } from 'express';
import { CurrentPrincipal, Public, RequirePermission } from '../auth/decorators';
import { assertCan, can, type Principal } from '../auth/principal';
import { StoreAccess } from '../catalogue/store-access';
import { badRequest, notFound, parse } from '../common/errors';
import { MediaDecisionInput } from '../contracts/schemas';
import { MediaService } from './media.service';
import { LocalMediaStorage, MEDIA_STORAGE, type MediaStorage } from './storage';

/** Transport cap: the Rules center limit (catalogue.photoMaxBytes) is checked after reading. */
const UPLOAD_HARD_CAP = 15_000_000; // not-a-rule: matches the rule's maximum
const QUEUE_PAGE = 50; // not-a-rule: list page size

/** Reads a raw request body (image bytes), refusing anything over the cap without buffering it all. */
export function readRaw(req: Request, cap = UPLOAD_HARD_CAP): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > cap) {
        reject(badRequest('PHOTO_TOO_LARGE', { maxBytes: cap }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

@Controller('v1')
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly access: StoreAccess,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  /** Upload a photo (body = the image bytes, Content-Type image/*). Merchant staff need CATALOGUE. */
  @Post('partner/stores/:id/media')
  async upload(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    await this.access.check(p, id, 'CATALOGUE');
    if (!String(req.headers['content-type'] ?? '').startsWith('image/')) throw badRequest('PHOTO_INVALID');
    return this.media.upload(id, await readRaw(req), { id: p.userId, ip: p.ip });
  }

  /** Photos waiting for moderation (first photos of stores not yet verified). */
  @Get('admin/media/pending')
  @RequirePermission('catalogue.VIEW')
  async pending(@CurrentPrincipal() p: Principal, @Query('country') country?: string) {
    const rows = await this.media.pending(QUEUE_PAGE, country);
    return rows
      .filter((m) => can(p, 'catalogue.VIEW', { countryCode: m.store.merchant.countryCode, cityId: m.store.cityId }))
      .map((m) => ({ ...this.media.present(m), store: { id: m.store.id, name: m.store.name }, createdAt: m.createdAt.toISOString() }));
  }

  @Post('admin/media/:id/decision')
  @HttpCode(200) // not-a-rule: HTTP status
  @RequirePermission('catalogue.APPROVE')
  async decide(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(MediaDecisionInput, body);
    const t = await this.media.storeOf(id);
    assertCan(p, 'catalogue.APPROVE', { countryCode: t.countryCode, cityId: t.cityId });
    return this.media.decide(id, input.decision === 'APPROVE', input.reason, { id: p.userId, ip: p.ip });
  }

  /** Development only: serves files written by the local storage. */
  @Public()
  @Get('media/files/stores/:storeId/:file')
  file(@Param('storeId', new ParseUUIDPipe()) storeId: string, @Param('file') file: string, @Res() res: Response) {
    if (!(this.storage instanceof LocalMediaStorage) || !/^[0-9a-f-]{36}-(thumb|medium|large)\.webp$/.test(file)) throw notFound('MEDIA_NOT_FOUND');
    const path = this.storage.path(`stores/${storeId}/${file}`);
    if (!existsSync(path)) throw notFound('MEDIA_NOT_FOUND');
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    createReadStream(path).pipe(res);
  }
}
