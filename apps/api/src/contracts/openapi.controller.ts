import { Controller, Get, Header, Module } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { buildOpenApi } from './openapi';

export const API_VERSION = '1.0.0'; // not-a-rule: API contract version (breaking changes need /v2, §16.12)

/** The OpenAPI document (§16.51), public like the API's shape itself; contains no data. */
@Controller('v1')
export class OpenApiController {
  private doc: ReturnType<typeof buildOpenApi> | null = null;

  @Public()
  @Get('openapi.json')
  @Header('Cache-Control', 'public, max-age=300')
  get() {
    this.doc ??= buildOpenApi(API_VERSION);
    return this.doc;
  }
}

@Module({ controllers: [OpenApiController] })
export class OpenApiModule {}
